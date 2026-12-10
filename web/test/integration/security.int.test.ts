import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { withRole, type DbContext } from '@/lib/db';
import { devExec } from './dev';

const IBAN = 'PK36SCBL0000001123456702';
const sfx = randomUUID().slice(0, 8).toUpperCase(); // unique per run: ledger rows can never be deleted
const digits = () => String(Math.floor(Math.random() * 1e6)).padStart(6, '0');

const errNo = (e: any): number | undefined => e?.number ?? e?.originalError?.info?.number;
async function errorNumber(p: Promise<unknown>): Promise<number | undefined> {
  try {
    await p;
  } catch (e) {
    return errNo(e);
  }
  throw new Error('expected the call to fail, but it succeeded');
}

const lines = (item: string, price = 450) =>
  JSON.stringify([{ item_code: item, quantity: 16, unit_price: price }]);

// every fixture id, filled in beforeAll
const f = {} as Record<string, number> & { item: string; prA: string; prB: string };

const ctx = (role: DbContext['role'], o: Partial<DbContext> = {}): DbContext => ({
  role, userId: 0, departmentId: null, vendorId: null, ...o,
});
const vendor1 = () => ctx('vendor', { userId: f.vu1, vendorId: f.v1 });
const vendor2 = () => ctx('vendor', { userId: f.vu2, vendorId: f.v2 });
const procurement = () => ctx('procurement', { userId: f.proc });
const finance = () => ctx('finance', { userId: f.fin });
const requester = () => ctx('requester', { userId: f.req, departmentId: f.dA });

const submit = (c: DbContext, invite: number, ref: string, price = 450) =>
  withRole(
    c,
    `EXEC app.usp_submit_quotation @invite_id = @invite, @quotation_ref = @ref, @freight = @freight,
       @lead = @lead, @fulfil = @fulfil, @valid_until = @valid_until, @terms = @terms,
       @perks = @perks, @lines_json = @lines`,
    { invite, ref, freight: 0, lead: 7, fulfil: 3, valid_until: '2099-12-31', terms: 'Net 30',
      perks: 'none', lines: lines(f.item, price) },
  );

const decide = (invoice: number, decision: string, reason: string | null) =>
  withRole(finance(), 'EXEC app.usp_record_decision @invoice_id = @invoice, @decision = @decision, @reason = @reason',
    { invoice, decision, reason });

const status = async (id: number) =>
  (await devExec('SELECT status FROM app.invoices WHERE invoice_id = @id', { id })).recordset[0].status;

async function one(q: string, p: Record<string, unknown> = {}): Promise<number> {
  return Object.values((await devExec(q, p)).recordset[0])[0] as number;
}

describe.skipIf(!process.env.INTEGRATION)('security (integration)', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    f.dA = await one(`INSERT app.departments (code, name) OUTPUT inserted.department_id VALUES (@c, 'Dept A')`, { c: 'T' + digits() });
    f.dB = await one(`INSERT app.departments (code, name) OUTPUT inserted.department_id VALUES (@c, 'Dept B')`, { c: 'T' + digits() });
    for (const n of [1, 2]) {
      f[`v${n}`] = await one(
        `INSERT app.vendors (name, ntn, strn, email) OUTPUT inserted.vendor_id VALUES (@n, '1234567-8', '1234567890123', @e)`,
        { n: `Vendor ${n} ${sfx}`, e: `v${n}-${sfx}@example.test` },
      );
    }
    const user = (name: string, role: string, dept: number | null, vendor: number | null) =>
      one(
        `INSERT app.app_users (entra_oid, display_name, role, department_id, vendor_id)
         OUTPUT inserted.user_id VALUES (@oid, @n, @r, @d, @v)`,
        { oid: randomUUID(), n: `${name} ${sfx}`, r: role, d: dept, v: vendor },
      );
    f.req = await user('Requester', 'requester', f.dA, null);
    f.proc = await user('Procurement', 'procurement', null, null);
    f.fin = await user('Finance', 'finance', null, null);
    f.vu1 = await user('Vendor user 1', 'vendor', null, f.v1);
    f.vu2 = await user('Vendor user 2', 'vendor', null, f.v2);

    f.item = `T-ITEM-${sfx}`;
    await devExec(`INSERT app.items (item_code, description, uom) VALUES (@i, 'Test item', 'each')`, { i: f.item });

    f.prA = `PR-T-${sfx}-A`;
    f.prB = `PR-T-${sfx}-B`;
    const pr = (num: string, dept: number) =>
      one(
        `INSERT app.purchase_requisitions (pr_number, department_id, requested_by, required_by)
         OUTPUT inserted.pr_id VALUES (@n, @d, @u, '2099-01-01')`,
        { n: num, d: dept, u: f.req },
      );
    f.prIdA = await pr(f.prA, f.dA);
    f.prIdB = await pr(f.prB, f.dB);
    for (const id of [f.prIdA, f.prIdB]) {
      await devExec(`INSERT app.pr_lines (pr_id, item_code, quantity) VALUES (@id, @i, 16)`, { id, i: f.item });
    }

    await devExec(
      `INSERT app.vendor_bank_accounts (vendor_id, bank_name, account_title, iban) VALUES (@v, 'SCB', 'Vendor 1', @iban)`,
      { v: f.v1, iban: IBAN },
    );

    // open RFQ (closes in 1 hour) and one that already closed
    const rfq = (suffix: string, closes: string) =>
      one(
        `INSERT app.rfqs (rfq_number, pr_id, issued_by, closes_at)
         OUTPUT inserted.rfq_id VALUES (@n, @pr, @u, ${closes})`,
        { n: `RFQ-T-${sfx}-${suffix}`, pr: f.prIdA, u: f.proc },
      );
    f.rfq = await rfq('1', 'DATEADD(HOUR, 1, SYSUTCDATETIME())');
    f.rfqPast = await rfq('2', 'DATEADD(HOUR, -1, SYSUTCDATETIME())');
    const invite = (rfqId: number, v: number) =>
      one(`INSERT app.rfq_invites (rfq_id, vendor_id) OUTPUT inserted.invite_id VALUES (@r, @v)`, { r: rfqId, v });
    f.inv1 = await invite(f.rfq, f.v1);
    f.inv2 = await invite(f.rfq, f.v2);
    f.invPast = await invite(f.rfqPast, f.v1);

    // invoices: an approved one and a blocked duplicate of it, plus a held one for the reason check
    f.po = await one(
      `INSERT app.purchase_orders (po_number, vendor_id, delivery_deadline, payment_terms)
       OUTPUT inserted.po_id VALUES (@n, @v, '2099-01-01', 'Net 30')`,
      { n: `PO-T-${sfx}`, v: f.v1 },
    );
    const invoice = (num: string, st: string) =>
      one(
        `INSERT app.invoices (invoice_number, vendor_id, po_id, source, status, uploaded_by)
         OUTPUT inserted.invoice_id VALUES (@n, @v, @po, 'xlsx', @s, @u)`,
        { n: num, v: f.v1, po: f.po, s: st, u: f.fin },
      );
    f.invApproved = await invoice(`INV-T-${sfx}-D`, 'approved');
    f.invBlocked = await invoice(`INV-T-${sfx}-D`, 'blocked');
    f.invHeld = await invoice(`INV-T-${sfx}-H`, 'held');
  }, 120_000);

  it('vendor sees only own quotations', async () => {
    await submit(vendor1(), f.inv1, `Q1-${sfx}`);
    await submit(vendor2(), f.inv2, `Q2-${sfx}`);
    const r = await withRole<{ invite_id: number }>(
      vendor1(),
      'SELECT invite_id FROM app.quotations WHERE invite_id IN (@a, @b)',
      { a: f.inv1, b: f.inv2 },
    );
    expect(r.recordset.map((x) => x.invite_id)).toEqual([f.inv1]);
  });

  it('vendor cannot see which other vendors were invited', async () => {
    const r = await withRole<{ invite_id: number }>(vendor1(),
      'SELECT invite_id FROM app.rfq_invites WHERE invite_id IN (@a, @b)', { a: f.inv1, b: f.inv2 });
    expect(r.recordset.map((x) => x.invite_id)).toEqual([f.inv1]);
  });

  it('usp_open_bids before deadline throws 50002', async () => {
    expect(await errorNumber(withRole(procurement(), 'EXEC app.usp_open_bids @rfq_id = @r', { r: f.rfq }))).toBe(50002);
  });

  it('latest revision wins', async () => {
    await submit(vendor1(), f.inv1, `Q1R2-${sfx}`, 440);
    const r = await withRole<{ revision: number }>(
      vendor1(),
      'SELECT revision FROM app.v_current_quotations WHERE invite_id = @i',
      { i: f.inv1 },
    );
    expect(r.recordset.map((x) => x.revision)).toEqual([2]);
  });

  it('submission after deadline is refused', async () => {
    expect(await errorNumber(submit(vendor1(), f.invPast, `QP-${sfx}`))).toBe(50001);
  });

  it('procurement cannot read quotations before bids are opened, can after usp_open_bids', async () => {
    const q = 'SELECT quotation_id FROM app.quotations WHERE invite_id IN (@a, @b)';
    const p = { a: f.inv1, b: f.inv2 };
    expect((await withRole(procurement(), q, p)).recordset).toHaveLength(0);

    // move the deadline into the past (rfqs is a normal table), then open
    await devExec(`UPDATE app.rfqs SET closes_at = DATEADD(HOUR, -1, SYSUTCDATETIME()) WHERE rfq_id = @r`, { r: f.rfq });
    await withRole(procurement(), 'EXEC app.usp_open_bids @rfq_id = @r', { r: f.rfq });
    expect((await withRole(procurement(), q, p)).recordset.length).toBeGreaterThan(0);
  });

  it('UPDATE on quotations fails', async () => {
    await expect(devExec('UPDATE app.quotations SET freight_charge = 0')).rejects.toThrow();
  });

  it('procurement sees masked IBAN, finance sees full IBAN', async () => {
    const q = 'SELECT iban FROM app.vendor_bank_accounts WHERE vendor_id = @v';
    const m = await withRole<{ iban: string }>(procurement(), q, { v: f.v1 });
    expect(m.recordset[0].iban).toContain('XXXX');
    expect(m.recordset[0].iban).not.toBe(IBAN);
    const full = await withRole<{ iban: string }>(finance(), q, { v: f.v1 });
    expect(full.recordset[0].iban).toBe(IBAN);
  });

  it('requester sees only own department PRs', async () => {
    const r = await withRole<{ pr_number: string }>(
      requester(),
      'SELECT pr_number FROM app.purchase_requisitions WHERE pr_number IN (@a, @b)',
      { a: f.prA, b: f.prB },
    );
    expect(r.recordset.map((x) => x.pr_number)).toEqual([f.prA]);
  });

  it('override without reason is refused', async () => {
    await expect(decide(f.invHeld, 'override', 'short')).rejects.toThrow();
    expect(await status(f.invHeld)).toBe('held');
  });

  it('overriding a blocked duplicate fails', async () => {
    expect(await errorNumber(decide(f.invBlocked, 'override', 'Vendor confirmed this is not a duplicate'))).toBe(2601);
    expect(await status(f.invBlocked)).toBe('blocked');
  });

  it("vendor cannot read another vendor's invoice details or bank requests", async () => {
    await devExec(`INSERT app.match_results (invoice_id, outcome, expected_payable, invoiced, overbilled) VALUES (@i, 'hold', 0, 0, 0)`, { i: f.invHeld });
    const sql = `SELECT (SELECT COUNT(*) FROM app.match_results WHERE invoice_id = @i) AS m,
                        (SELECT COUNT(*) FROM app.vendor_bank_change_requests WHERE vendor_id = @v) AS b`;
    expect((await withRole<{ m: number }>(vendor1(), sql, { i: f.invHeld, v: f.v1 })).recordset[0].m).toBe(1);
    expect((await withRole<{ m: number; b: number }>(vendor2(), sql, { i: f.invHeld, v: f.v1 })).recordset[0]).toEqual({ m: 0, b: 0 });
    expect(await errorNumber(withRole(vendor2(),
      `INSERT app.vendor_bank_change_requests (vendor_id, new_iban, new_bank_name) VALUES (@v, 'PK00TEST0000000000000000', 'X')`,
      { v: f.v1 }))).toBe(33504);
  });

  it('vendor_role cannot read vendor_bank_accounts', async () => {
    expect(await errorNumber(withRole(vendor1(), 'SELECT iban FROM app.vendor_bank_accounts'))).toBe(229);
  });

  it('usp_bank_check returns only a match flag', async () => {
    const check = (c: DbContext, vendor: number, iban: string) =>
      withRole<{ iban_matches: boolean; valid_from: Date }>(
        c, 'EXEC app.usp_bank_check @vendor_id = @vendor, @iban = @iban', { vendor, iban });
    const ok = await check(vendor1(), f.v1, 'pk36 scbl 0000 0011 2345 6702');
    expect(Object.keys(ok.recordset.columns)).toEqual(['iban_matches', 'valid_from']);
    expect(ok.recordset[0].iban_matches).toBe(true);
    const bad = await check(vendor1(), f.v1, 'PK36SCBL0000009999999999');
    expect(bad.recordset[0].iban_matches).toBe(false);
    expect(await errorNumber(check(vendor2(), f.v1, IBAN))).toBe(50003);
  });

  it('ledger verification succeeds after quotations are inserted', async () => {
    await expect(
      devExec(`DECLARE @t TABLE (d NVARCHAR(MAX));
        INSERT @t EXEC sys.sp_generate_database_ledger_digest;
        DECLARE @d NVARCHAR(MAX) = (SELECT d FROM @t);
        EXEC sys.sp_verify_database_ledger @d;`),
    ).resolves.toBeDefined();
  });
});
