import {
  VaultConfigError,
  VaultDecryptError,
  decryptSecret,
  encryptSecret,
  generateVaultKey,
  parseVaultKeys,
  redactSecrets,
  rotateSecret,
  secretFingerprint,
  secretKeyId,
} from './secret-crypto.util';

const k1 = generateVaultKey();
const k2 = generateVaultKey();

describe('parseVaultKeys', () => {
  it('requires configuration', () => {
    expect(() => parseVaultKeys(undefined)).toThrow(VaultConfigError);
    expect(() => parseVaultKeys('  ')).toThrow(VaultConfigError);
  });
  it('rejects malformed keys', () => {
    expect(() => parseVaultKeys('onlykey')).toThrow(VaultConfigError);
    expect(() => parseVaultKeys(`bad id:${k1}`)).toThrow(/ids/);
    expect(() => parseVaultKeys('a:c2hvcnQ=')).toThrow(/32 bytes/);
    expect(() => parseVaultKeys(`a:${k1},a:${k2}`)).toThrow(/unique/);
  });
  it('parses several keys in order', () => {
    const keys = parseVaultKeys(`new:${k2}, old:${k1}`);
    expect(keys.map((k) => k.id)).toEqual(['new', 'old']);
  });
});

describe('encryptSecret / decryptSecret', () => {
  const keys = parseVaultKeys(`k1:${k1}`);

  it('round-trips and never contains the plaintext', () => {
    const stored = encryptSecret('s3cr3t-Pa$$word ünïcode', keys, 'org1:cred1');
    expect(stored).not.toContain('s3cr3t');
    expect(stored.startsWith('v1.k1.')).toBe(true);
    expect(decryptSecret(stored, keys, 'org1:cred1')).toBe('s3cr3t-Pa$$word ünïcode');
  });

  it('uses a fresh IV every time', () => {
    expect(encryptSecret('same', keys)).not.toBe(encryptSecret('same', keys));
  });

  it('refuses empty values', () => {
    expect(() => encryptSecret('', keys)).toThrow(VaultConfigError);
  });

  it('fails when the context differs (ciphertext moved to another row or organisation)', () => {
    const stored = encryptSecret('value', keys, 'org1:cred1');
    expect(() => decryptSecret(stored, keys, 'org2:cred1')).toThrow(VaultDecryptError);
  });

  it('fails when the ciphertext, tag or iv is altered', () => {
    const [v, id, iv, tag, data] = encryptSecret('value', keys).split('.');
    const flip = (text: string) => (text[0] === 'A' ? 'B' : 'A') + text.slice(1);
    expect(() => decryptSecret([v, id, iv, tag, flip(data)].join('.'), keys)).toThrow(VaultDecryptError);
    expect(() => decryptSecret([v, id, iv, flip(tag), data].join('.'), keys)).toThrow(VaultDecryptError);
    expect(() => decryptSecret([v, id, flip(iv), tag, data].join('.'), keys)).toThrow(VaultDecryptError);
  });

  it('fails for unknown versions, formats and key ids', () => {
    expect(() => decryptSecret('garbage', keys)).toThrow(/format/);
    expect(() => decryptSecret('v2.k1.a.b.c', keys)).toThrow(/format/);
    const stored = encryptSecret('value', keys);
    expect(() => decryptSecret(stored, parseVaultKeys(`other:${k2}`))).toThrow(/not available/);
  });

  it('does not decrypt with a different key of the same id', () => {
    const stored = encryptSecret('value', keys);
    expect(() => decryptSecret(stored, parseVaultKeys(`k1:${k2}`))).toThrow(VaultDecryptError);
  });
});

describe('key rotation', () => {
  it('re-encrypts under the newest key and still reads old values', () => {
    const oldKeys = parseVaultKeys(`k1:${k1}`);
    const rotatedKeys = parseVaultKeys(`k2:${k2},k1:${k1}`);
    const stored = encryptSecret('value', oldKeys, 'ctx');
    expect(secretKeyId(stored)).toBe('k1');
    expect(decryptSecret(stored, rotatedKeys, 'ctx')).toBe('value');
    const rotated = rotateSecret(stored, rotatedKeys, 'ctx');
    expect(secretKeyId(rotated)).toBe('k2');
    expect(decryptSecret(rotated, parseVaultKeys(`k2:${k2}`), 'ctx')).toBe('value');
  });
});

describe('secretFingerprint', () => {
  it('is stable, short and does not reveal the value', () => {
    expect(secretFingerprint('abc')).toBe(secretFingerprint('abc'));
    expect(secretFingerprint('abc')).toMatch(/^sha256:[0-9a-f]{8}$/);
    expect(secretFingerprint('abc')).not.toBe(secretFingerprint('abd'));
  });
});

describe('redactSecrets', () => {
  it('masks bearer tokens, basic auth, key=value pairs, URL passwords and known values', () => {
    const input = [
      'Authorization: Bearer abc123def456ghi789',
      'authorization: Basic dXNlcjpwYXNz',
      '{"password":"hunter2","api_key":"AKIA123456","name":"keep-me"}',
      'postgres://admin:topsecret@db.example.com/app',
      'token=xyz987 and the raw value MySpecialValue appears here',
    ].join('\n');
    const out = redactSecrets(input, ['MySpecialValue']);
    expect(out).not.toMatch(/abc123def456|dXNlcjpwYXNz|hunter2|AKIA123456|topsecret|xyz987|MySpecialValue/);
    expect(out).toContain('keep-me');
    expect(out).toContain('db.example.com');
  });
  it('ignores very short known secrets so it does not mangle text', () => {
    expect(redactSecrets('a b c', ['a'])).toBe('a b c');
  });
});
