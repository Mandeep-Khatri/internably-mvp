import { PrismaService } from '../prisma/prisma.service';
import { CompanyLogoService } from './company-logo.service';

const record = (value: unknown, rank = 'normal') => ({ rank, mainsnak: { datavalue: { value } } });

const organization = {
  claims: {
    P31: [record({ id: 'Q783794' })],
    P856: [record('https://example.com')],
    P154: [record('Example mark.svg', 'preferred'), record('Old mark.svg', 'deprecated')],
  },
};

const imageUrl = 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/Example_mark.svg/128px-Example_mark.svg.png';
const sourceUrl = 'https://commons.wikimedia.org/wiki/File:Example_mark.svg';
const licenseUrl = 'https://creativecommons.org/licenses/by/4.0/';

const file = {
  query: {
    pages: [{
      imageinfo: [{
        thumburl: imageUrl,
        descriptionurl: sourceUrl,
        extmetadata: {
          Artist: { value: '<div>Example &amp; Co.</div>' },
          LicenseShortName: { value: 'CC BY 4.0' },
          LicenseUrl: { value: licenseUrl },
        },
      }],
    }],
  },
};

describe('CompanyLogoService', () => {
  const prisma = { company: { findUnique: jest.fn() } };
  let service: CompanyLogoService;
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    prisma.company.findUnique.mockReset().mockResolvedValue({ name: 'Example Inc.' });
    service = new CompanyLogoService(prisma as unknown as PrismaService);
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => jest.restoreAllMocks());

  function reply(data: unknown) {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => data });
  }

  function exactSearch() {
    reply({ search: [{ id: 'Q1', label: 'Example', match: { text: 'Example Inc.' } }] });
  }

  it('uses an exact alias and a preferred logo, with the source and attribution', async () => {
    exactSearch();
    reply({ entities: { Q1: organization } });
    reply(file);

    await expect(service.forCompany('company-1')).resolves.toEqual({
      imageUrl, sourceUrl, licenseUrl, license: 'CC BY 4.0', credit: 'Example & Co.',
    });
    const searchUrl = fetchMock.mock.calls[0][0] as URL;
    const fileUrl = fetchMock.mock.calls[2][0] as URL;
    expect(searchUrl.hostname).toBe('www.wikidata.org');
    expect(searchUrl.searchParams.get('search')).toBe('Example Inc.');
    expect(fileUrl.hostname).toBe('commons.wikimedia.org');
    expect(fileUrl.searchParams.get('titles')).toBe('File:Example mark.svg');
  });

  it('skips similar names and caches the miss', async () => {
    reply({ search: [{ id: 'Q1', label: 'Example Inc. Australia' }] });

    await expect(service.forCompany('company-1')).resolves.toBeNull();
    await expect(service.forCompany('company-1')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('accepts a public-domain logo from the Wikimedia thumbnail host', async () => {
    const thumbnail = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/12/Example_mark.svg/250px-Example_mark.svg.png?utm_source=commons.wikimedia.org';
    exactSearch();
    reply({ entities: { Q1: organization } });
    reply({ query: { pages: [{ imageinfo: [{
      thumburl: thumbnail,
      url: 'https://upload.wikimedia.org/wikipedia/commons/1/12/Example_mark.svg',
      descriptionurl: sourceUrl,
      extmetadata: { LicenseShortName: { value: 'Public domain' } },
    }] }] } });

    await expect(service.forCompany('company-1')).resolves.toEqual({
      imageUrl: thumbnail, sourceUrl, licenseUrl: null, license: 'Public domain', credit: null,
    });
  });

  it('skips ambiguous organizations even if only one has a logo', async () => {
    reply({ search: [{ id: 'Q1', label: 'Example Inc.' }, { id: 'Q2', label: 'example inc.' }] });
    reply({ entities: { Q1: organization, Q2: { claims: { P31: organization.claims.P31, P856: organization.claims.P856 } } } });

    await expect(service.forCompany('company-1')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns the briefcase fallback when no usable Commons image is available', async () => {
    exactSearch();
    reply({ entities: { Q1: organization } });
    reply({ query: { pages: [{ imageinfo: [{
      descriptionurl: sourceUrl,
      thumburl: 'https://example.com/fake.png',
      extmetadata: { LicenseShortName: { value: 'Public domain' } },
    }] }] } });

    await expect(service.forCompany('company-1')).resolves.toBeNull();
  });

  it('reuses concurrent lookups and falls back when Wikimedia is unavailable', async () => {
    fetchMock.mockRejectedValueOnce(new Error('upstream timeout'));

    await expect(Promise.all([service.forCompany('company-1'), service.forCompany('company-1')])).resolves.toEqual([null, null]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not look up a company ID that is unavailable', async () => {
    prisma.company.findUnique.mockResolvedValue(null);

    await expect(service.forCompany('missing')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
