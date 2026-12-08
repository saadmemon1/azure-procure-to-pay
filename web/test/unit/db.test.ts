import { describe, it, expect } from 'vitest';
import { roleUser, buildRoleBatch, sqlDecl, type Role } from '@/lib/db';

describe('db helpers', () => {
  it('roleUser maps roles', () => {
    expect(roleUser('vendor')).toBe('vendor_role');
    expect(() => roleUser('admin' as Role)).toThrow();
  });
  it('buildRoleBatch shape', () => {
    const b = buildRoleBatch(['a']);
    expect(b.startsWith('EXECUTE AS USER = @__role_user;')).toBe(true);
    expect(b).toContain('EXEC sp_executesql @__body, @__decl, @a = @a');
    expect(b).toContain('BEGIN CATCH IF @@TRANCOUNT > 0 ROLLBACK; REVERT; THROW; END CATCH');
    expect(b.endsWith('REVERT;')).toBe(true);
  });
  it('buildRoleBatch rejects bad names', () => {
    expect(() => buildRoleBatch(['a; DROP'])).toThrow();
  });
  it('sqlDecl maps types', () => {
    expect(sqlDecl({ a: 1, b: 'x', c: 1.5, d: null })).toBe(
      '@a int, @b nvarchar(max), @c decimal(18,4), @d nvarchar(max)',
    );
  });
});
