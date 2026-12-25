import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

type CompanyLogo = {
  imageUrl: string;
  sourceUrl: string;
  credit: string | null;
  license: string;
  licenseUrl: string | null;
};

type Statement = {
  rank?: 'preferred' | 'normal' | 'deprecated';
  mainsnak?: { datavalue?: { value?: unknown } };
};

type Entity = { claims?: Record<string, Statement[]> };
type SearchResult = { id: string; label?: string; match?: { text?: string } };
type FileInfo = {
  thumburl?: string;
  url?: string;
  descriptionurl?: string;
  extmetadata?: Record<string, { value?: string }>;
};

const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const LOGO_CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
const MISS_CACHE_TTL = 6 * 60 * 60 * 1000;
const ERROR_CACHE_TTL = 60 * 1000;
const COMPANY_TYPES = new Set(['Q783794', 'Q4830453', 'Q6881511', 'Q167037', 'Q891723', 'Q658255', 'Q43229']);

function normalizeName(value: string) {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function claimValues(entity: Entity, property: string) {
  const statements = (entity.claims?.[property] ?? []).filter(
    (statement) => statement.rank !== 'deprecated' && statement.mainsnak?.datavalue?.value !== undefined,
  );
  const preferred = statements.filter((statement) => statement.rank === 'preferred');
  return (preferred.length ? preferred : statements).map((statement) => statement.mainsnak?.datavalue?.value);
}

function isOrganization(entity: Entity) {
  const hasWebsite = claimValues(entity, 'P856').some((value) => typeof value === 'string' && /^https?:\/\//i.test(value));
  const hasCompanyType = claimValues(entity, 'P31').some((value) =>
    value !== null && typeof value === 'object' && 'id' in value && typeof value.id === 'string' && COMPANY_TYPES.has(value.id),
  );
  return hasWebsite && (hasCompanyType || claimValues(entity, 'P452').length > 0 || claimValues(entity, 'P1454').length > 0);
}

function trustedUrl(value: string | undefined, ...hostnames: string[]) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && hostnames.includes(url.hostname) && !url.port && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function creditText(value?: string) {
  return value?.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim().slice(0, 220) || null;
}

function readLogo(file?: FileInfo): CompanyLogo | null {
  const image = trustedUrl(file?.thumburl, 'thumb.wikimedia.org', 'upload.wikimedia.org')
    ?? trustedUrl(file?.url, 'upload.wikimedia.org');
  const source = trustedUrl(file?.descriptionurl, 'commons.wikimedia.org');
  const license = file?.extmetadata?.LicenseShortName?.value?.trim();
  const licenseUrl = trustedUrl(file?.extmetadata?.LicenseUrl?.value, 'creativecommons.org');
  const credit = creditText(file?.extmetadata?.Attribution?.value || file?.extmetadata?.Artist?.value);
  if (!image || !/\.(?:png|jpe?g|webp)$/i.test(image.pathname) || !source || !license) return null;

  const isPublic = /^(?:public domain|cc0(?: 1\.0)?)$/i.test(license);
  const hasAttribution = /^cc by(?:-sa)? \d\.\d$/i.test(license) && credit && licenseUrl;
  if (!isPublic && !hasAttribution) return null;
  return {
    imageUrl: image.href,
    sourceUrl: source.href,
    credit,
    license,
    licenseUrl: licenseUrl?.href ?? null,
  };
}

@Injectable()
export class CompanyLogoService {
  private readonly cache = new Map<string, { logo: CompanyLogo | null; expiresAt: number }>();
  private readonly pending = new Map<string, Promise<CompanyLogo | null>>();

  constructor(private readonly prisma: PrismaService) {}

  async forCompany(companyId: string): Promise<CompanyLogo | null> {
    if (!/^[a-z0-9_-]{1,64}$/i.test(companyId)) return null;
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
    const name = company?.name.trim();
    if (!name || name.length > 120) return null;

    const key = normalizeName(name);
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.logo;

    const existing = this.pending.get(key);
    if (existing) return existing;
    if (this.pending.size >= 4) return null;

    const request = this.lookup(name, key)
      .then((logo) => this.cacheResult(key, logo, logo ? LOGO_CACHE_TTL : MISS_CACHE_TTL))
      .catch(() => this.cacheResult(key, null, ERROR_CACHE_TTL))
      .finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }

  private cacheResult(key: string, logo: CompanyLogo | null, ttl: number) {
    this.cache.delete(key);
    if (this.cache.size >= 500) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { logo, expiresAt: Date.now() + ttl });
    return logo;
  }

  private async lookup(name: string, key: string): Promise<CompanyLogo | null> {
    const signal = AbortSignal.timeout(6000);
    const search = await this.wikiRequest<{ search?: SearchResult[] }>(WIKIDATA, {
      action: 'wbsearchentities', search: name, language: 'en', type: 'item', limit: '10',
    }, signal);
    const ids = [...new Set((search.search ?? [])
      .filter((item) => /^Q\d+$/.test(item.id)
        && [item.label, item.match?.text].some((label) => typeof label === 'string' && normalizeName(label) === key))
      .map((item) => item.id))];
    if (ids.length === 0) return null;

    const details = await this.wikiRequest<{ entities?: Record<string, Entity> }>(WIKIDATA, {
      action: 'wbgetentities', ids: ids.join('|'), props: 'claims',
    }, signal);
    const organizations = Object.values(details.entities ?? {}).filter(isOrganization);
    if (organizations.length !== 1) return null;

    const filenames = [...new Set(claimValues(organizations[0], 'P154').filter(
      (value): value is string => typeof value === 'string' && /\.(?:svg|png|jpe?g|webp)$/i.test(value) && !value.includes('|'),
    ))];
    if (filenames.length === 0) return null;

    const files = await this.wikiRequest<{ query?: { pages?: Array<{ imageinfo?: FileInfo[] }> } }>(COMMONS, {
      action: 'query', titles: filenames.slice(0, 3).map((name) => `File:${name}`).join('|'),
      prop: 'imageinfo', iiprop: 'url|extmetadata',
      iiurlwidth: '128', iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist|Attribution',
    }, signal);
    for (const page of files.query?.pages ?? []) {
      const logo = readLogo(page.imageinfo?.[0]);
      if (logo) return logo;
    }
    return null;
  }

  private async wikiRequest<T>(endpoint: string, params: Record<string, string>, signal: AbortSignal): Promise<T> {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params }).toString();
    const response = await fetch(url, {
      signal,
      redirect: 'error',
      headers: { 'User-Agent': 'Internably/1.0 (https://internably.com)', Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Wikimedia lookup returned ${response.status}`);
    const result = await response.json() as T & { error?: unknown };
    if (result.error) throw new Error('Wikimedia lookup was unavailable');
    return result;
  }
}
