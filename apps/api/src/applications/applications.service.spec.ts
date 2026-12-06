import { ApplicationsService } from './applications.service';

describe('Application age eligibility', () => {
  const form = {
    firstName: 'Example', lastName: 'Student', email: 'student@example.edu', school: 'Example College',
    major: 'Computer Science', graduationYear: 2028, city: 'Example City',
  };
  const create = jest.fn();
  const service = new ApplicationsService({ application: { create } } as never);

  beforeEach(() => create.mockClear());

  it.each([undefined, false])('does not save an application with age confirmation %s', (ageConfirmed) => {
    expect(() => service.submit(null, { ...form, ageConfirmed })).toThrow('18 years old or older');
    expect(create).not.toHaveBeenCalled();
  });

  it('accepts an affirmative confirmation without saving age information', () => {
    service.submit(null, { ...form, ageConfirmed: true });
    expect(create).toHaveBeenCalledWith({ data: { userId: null, ...form } });
  });
});
