import { FormControl, Validators } from '@angular/forms';
import { emailWithDomainValidator } from './email.util';

describe('emailWithDomainValidator (BUG-3732)', () => {
  const check = (value: unknown) => emailWithDomainValidator(new FormControl(value));

  it('accepts normal addresses', () => {
    for (const v of ['admin@lfeen.sa', 'a.b+c@sub.example.com', 'x@y.co']) {
      expect(check(v)).withContext(v).toBeNull();
    }
  });

  it('rejects a domain without a dot, which Validators.email accepts', () => {
    expect(Validators.email(new FormControl('a@b'))).toBeNull();
    expect(check('a@b')).toEqual({ email: true });
    expect(check('admin@localhost')).toEqual({ email: true });
  });

  it('still rejects everything Validators.email rejects', () => {
    for (const v of ['abc', 'admin.lfeen.com', 'a@@b.com', 'a b@c.com', 'عربي@مثال.كوم', '<script>@x.com', 'a@b.']) {
      expect(check(v)).withContext(v).toEqual({ email: true });
    }
  });

  it('leaves empty values to Validators.required', () => {
    expect(check('')).toBeNull();
    expect(check(null)).toBeNull();
  });
});
