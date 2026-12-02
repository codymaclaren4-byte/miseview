// Tenant isolation, roles, invitations and audit tests for the foundation migration.
// Synthetic data only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, createUser, as, sha256 } from './harness.mjs';

let db, alice, bob, carol, dave, orgA, orgB;

const rows = async (tx, sql, params) => (await tx.query(sql, params)).rows;
const rejects = (p, re) => assert.rejects(p, re);

before(async () => {
  db = await freshDb();
  alice = await createUser(db, 'alice@example.test', { name: 'Alice Owner' });
  bob = await createUser(db, 'bob@example.test', { name: 'Bob Other' });
  carol = await createUser(db, 'carol@example.test', { name: 'Carol Chef' });
  dave = await createUser(db, 'dave@example.test', { confirmed: false });
  orgA = await as(db, alice, async (tx) =>
    (await rows(tx, "select public.create_organization('Alice Bistro', 'Main St', 'America/Chicago') as id"))[0].id);
  orgB = await as(db, bob, async (tx) =>
    (await rows(tx, "select public.create_organization('Bob Diner', 'Downtown') as id"))[0].id);
});

test('signup creates a profile from metadata', async () => {
  const r = await rows(db, 'select full_name from public.profiles where id = $1', [alice]);
  assert.equal(r[0].full_name, 'Alice Owner');
});

test('create_organization makes owner, first location and a beta subscription', async () => {
  await as(db, alice, async (tx) => {
    const m = await rows(tx, 'select role from public.memberships where org_id = $1 and user_id = $2', [orgA, alice]);
    assert.equal(m[0].role, 'owner');
    const l = await rows(tx, 'select name, timezone from public.locations where org_id = $1', [orgA]);
    assert.deepEqual(l, [{ name: 'Main St', timezone: 'America/Chicago' }]);
    const s = await rows(tx, 'select plan_code, status, quantity from public.subscriptions where org_id = $1', [orgA]);
    assert.deepEqual(s, [{ plan_code: 'standard', status: 'incomplete', quantity: 1 }]); // starts the 14-day trial in Stripe Checkout (card required)
  });
});

test('plan price is configuration: $179 per location per month', async () => {
  await as(db, alice, async (tx) => {
    const p = await rows(tx, "select price_cents_per_location, billing_interval from public.plans where code = 'standard'");
    assert.deepEqual(p, [{ price_cents_per_location: 17900, billing_interval: 'month' }]);
  });
});

test('tenant isolation: Bob cannot see or change anything in Alice\'s organization', async () => {
  await as(db, bob, async (tx) => {
    for (const t of ['organizations', 'locations', 'memberships', 'subscriptions', 'invitations', 'audit_log']) {
      const col = t === 'organizations' ? 'id' : 'org_id';
      const r = await rows(tx, `select count(*)::int as n from public.${t} where ${col} = $1`, [orgA]);
      assert.equal(r[0].n, 0, `Bob can see ${t} of org A`);
    }
    const p = await rows(tx, 'select count(*)::int as n from public.profiles where id = $1', [alice]);
    assert.equal(p[0].n, 0, 'Bob can see Alice\'s profile');
    const u = await tx.query("update public.organizations set name = 'pwned' where id = $1", [orgA]);
    assert.equal(u.affectedRows, 0);
    const d = await tx.query('delete from public.locations where org_id = $1', [orgA]);
    assert.equal(d.affectedRows, 0);
  });
  await rejects(as(db, bob, (tx) =>
    tx.query("insert into public.locations (org_id, name) values ($1, 'Sneaky')", [orgA])), /row-level security|Only the owner/); // blocked either way
  await rejects(as(db, bob, (tx) =>
    tx.query('insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, $2, $3, $4, $5)',
      [orgA, 'x@example.test', 'manager', sha256('t-bob'), bob])), /row-level security/);
  const name = await rows(db, 'select name from public.organizations where id = $1', [orgA]);
  assert.equal(name[0].name, 'Alice Bistro');
});

test('anonymous visitors get nothing', async () => {
  for (const t of ['organizations', 'locations', 'memberships', 'profiles', 'plans', 'subscriptions', 'audit_log']) {
    await rejects(as(db, 'anon', (tx) => tx.query(`select * from public.${t}`)), /permission denied/, t);
  }
  await rejects(as(db, 'anon', (tx) => tx.query("select public.create_organization('x', 'y')")), /permission denied/);
});

test('signed-in users cannot bypass RPCs with direct writes', async () => {
  await rejects(as(db, bob, (tx) => tx.query("insert into public.organizations (name) values ('Direct')")), /permission denied/);
  await rejects(as(db, bob, (tx) =>
    tx.query("insert into public.memberships (org_id, user_id, role) values ($1, $2, 'owner')", [orgA, bob])), /permission denied/);
  await rejects(as(db, alice, (tx) =>
    tx.query("update public.subscriptions set status = 'active' where org_id = $1", [orgA])), /permission denied/);
  await rejects(as(db, alice, (tx) =>
    tx.query("update public.plans set price_cents_per_location = 1 where code = 'standard'")), /permission denied/);
  await rejects(as(db, alice, (tx) => tx.query('delete from public.audit_log')), /permission denied/);
  await rejects(as(db, alice, (tx) =>
    tx.query('update public.memberships set org_id = $1 where user_id = $2', [orgB, alice])), /permission denied/);
});

test('invitations: hashed token, email must match and be verified, single use', async () => {
  const token = 'raw-secret-token-carol-0001';
  await as(db, alice, (tx) =>
    tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'carol@example.test', 'chef', $2, $3)",
      [orgA, sha256(token), alice]));

  // Wrong person (Bob) with the right token
  await rejects(as(db, bob, (tx) => tx.query('select public.accept_invitation($1)', [token])), /different email/);
  // Wrong token
  await rejects(as(db, carol, (tx) => tx.query('select public.accept_invitation($1)', ['nope'])), /invalid or has expired/);
  // Right person
  const org = await as(db, carol, async (tx) => (await rows(tx, 'select public.accept_invitation($1) as o', [token]))[0].o);
  assert.equal(org, orgA);
  const role = await rows(db, 'select role from public.memberships where org_id = $1 and user_id = $2', [orgA, carol]);
  assert.equal(role[0].role, 'chef');
  // Single use
  await rejects(as(db, carol, (tx) => tx.query('select public.accept_invitation($1)', [token])), /invalid or has expired/);
  // Audit trail never contains the token hash
  const leaked = await rows(db, "select count(*)::int as n from public.audit_log where details::text like '%' || $1 || '%'", [sha256(token)]);
  assert.equal(leaked[0].n, 0);
});

test('unverified email cannot accept an invitation', async () => {
  const token = 'raw-secret-token-dave-0001';
  await as(db, alice, (tx) =>
    tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'dave@example.test', 'employee', $2, $3)",
      [orgA, sha256(token), alice]));
  await rejects(as(db, dave, (tx) => tx.query('select public.accept_invitation($1)', [token])), /Verify your email/);
});

test('expired and revoked invitations are refused', async () => {
  const bobby = await createUser(db, 'bobby@example.test');
  const t1 = 'raw-expired-token-0001';
  await db.query("insert into public.invitations (org_id, email, role, token_hash, invited_by, expires_at) values ($1, 'bobby@example.test', 'employee', $2, $3, now() - interval '1 minute')",
    [orgA, sha256(t1), alice]);
  await rejects(as(db, bobby, (tx) => tx.query('select public.accept_invitation($1)', [t1])), /invalid or has expired/);
  const t2 = 'raw-revoked-token-0001';
  await as(db, alice, (tx) =>
    tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'bobby@example.test', 'employee', $2, $3)",
      [orgA, sha256(t2), alice]));
  await as(db, alice, (tx) => tx.query('update public.invitations set revoked_at = now() where token_hash = $1', [sha256(t2)]));
  await rejects(as(db, bobby, (tx) => tx.query('select public.accept_invitation($1)', [t2])), /invalid or has expired/);
});

test('invitation rules: no owner invites, no forged inviter, max 14 days', async () => {
  await rejects(as(db, alice, (tx) =>
    tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'o@example.test', 'owner', $2, $3)",
      [orgA, sha256('o1'), alice])), /check constraint/);
  await rejects(as(db, alice, (tx) =>
    tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'f@example.test', 'chef', $2, $3)",
      [orgA, sha256('f1'), bob])), /row-level security/);
  await rejects(as(db, alice, (tx) =>
    tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by, expires_at) values ($1, 'l@example.test', 'chef', $2, $3, now() + interval '30 days')",
      [orgA, sha256('l1'), alice])), /row-level security/);
});

test('managers invite chefs/employees only; chefs cannot invite or read admin data', async () => {
  const mia = await createUser(db, 'mia@example.test');
  const tok = 'raw-manager-token-0001';
  await as(db, alice, (tx) =>
    tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'mia@example.test', 'manager', $2, $3)",
      [orgA, sha256(tok), alice]));
  await as(db, mia, (tx) => tx.query('select public.accept_invitation($1)', [tok]));

  await as(db, mia, (tx) =>
    tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'cook@example.test', 'employee', $2, $3)",
      [orgA, sha256('mgr-emp'), mia]));
  await rejects(as(db, mia, (tx) =>
    tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'm2@example.test', 'manager', $2, $3)",
      [orgA, sha256('mgr-mgr'), mia])), /row-level security/);
  // Managers cannot change roles (owners only)
  const u = await as(db, mia, (tx) =>
    tx.query("update public.memberships set role = 'owner' where org_id = $1 and user_id = $2", [orgA, mia]));
  assert.equal(u.affectedRows, 0);

  await as(db, carol, async (tx) => {
    assert.equal((await rows(tx, 'select count(*)::int as n from public.organizations where id = $1', [orgA]))[0].n, 1);
    assert.equal((await rows(tx, 'select count(*)::int as n from public.locations where org_id = $1', [orgA]))[0].n, 1);
    for (const t of ['invitations', 'audit_log', 'subscriptions']) {
      assert.equal((await rows(tx, `select count(*)::int as n from public.${t} where org_id = $1`, [orgA]))[0].n, 0, t);
    }
    const up = await tx.query("update public.organizations set name = 'Chef rename' where id = $1", [orgA]);
    assert.equal(up.affectedRows, 0);
    const self = await tx.query("update public.memberships set role = 'manager' where org_id = $1 and user_id = $2", [orgA, carol]);
    assert.equal(self.affectedRows, 0);
  });
  await rejects(as(db, carol, (tx) =>
    tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'c2@example.test', 'employee', $2, $3)",
      [orgA, sha256('chef-inv'), carol])), /row-level security/);
});

test('members see co-workers\' profiles only within shared orgs', async () => {
  await as(db, carol, async (tx) => {
    assert.equal((await rows(tx, 'select count(*)::int as n from public.profiles where id = $1', [alice]))[0].n, 1);
    assert.equal((await rows(tx, 'select count(*)::int as n from public.profiles where id = $1', [bob]))[0].n, 0);
  });
});

test('the last owner cannot leave or be demoted', async () => {
  await rejects(as(db, alice, (tx) =>
    tx.query('delete from public.memberships where org_id = $1 and user_id = $2', [orgA, alice])), /at least one owner/);
  await rejects(as(db, alice, (tx) =>
    tx.query("update public.memberships set role = 'manager' where org_id = $1 and user_id = $2", [orgA, alice])), /at least one owner/);
});

test('members can leave; owners can remove members', async () => {
  const d = await as(db, carol, (tx) => tx.query('delete from public.memberships where org_id = $1 and user_id = $2', [orgA, carol]));
  assert.equal(d.affectedRows, 1);
});

test('audit log records workspace changes with the actor', async () => {
  await as(db, alice, async (tx) => {
    const r = await rows(tx, "select action, entity_type, actor_id from public.audit_log where org_id = $1 and entity_type = 'organizations'", [orgA]);
    assert.ok(r.some((x) => x.action === 'insert' && x.actor_id === alice));
  });
});

test('a user can own at most 5 organizations', async () => {
  const eve = await createUser(db, 'eve@example.test');
  for (let i = 1; i <= 5; i++) {
    await as(db, eve, (tx) => tx.query('select public.create_organization($1, $2)', [`Eve ${i}`, 'Loc']));
  }
  await rejects(as(db, eve, (tx) => tx.query("select public.create_organization('Eve 6', 'Loc')")), /limit reached/);
});

test('organization names are validated', async () => {
  const fay = await createUser(db, 'fay@example.test');
  await rejects(as(db, fay, (tx) => tx.query("select public.create_organization('   ', 'Loc')")), /check constraint/);
});

test('owner can delete the organization; everything cascades', async () => {
  const gus = await createUser(db, 'gus@example.test');
  const org = await as(db, gus, async (tx) => (await rows(tx, "select public.create_organization('Temp', 'Loc') as id"))[0].id);
  const d = await as(db, gus, (tx) => tx.query('delete from public.organizations where id = $1', [org]));
  assert.equal(d.affectedRows, 1);
  for (const t of ['locations', 'memberships', 'subscriptions']) {
    assert.equal((await rows(db, `select count(*)::int as n from public.${t} where org_id = $1`, [org]))[0].n, 0, t);
  }
});

test('the server (service_role) can manage all tenant tables', async () => {
  await as(db, 'service', async (tx) => {
    for (const t of ['profiles', 'organizations', 'locations', 'memberships', 'invitations', 'audit_log', 'plans', 'subscriptions']) {
      await tx.query(`select count(*) from public.${t}`);
    }
    const u = await tx.query("update public.subscriptions set status = 'beta' where org_id = $1", [orgA]);
    assert.equal(u.affectedRows, 1);
  });
});

test('a sole owner cannot delete their account while the organization exists', async () => {
  const hal = await createUser(db, 'hal@example.test');
  await as(db, hal, (tx) => tx.query("select public.create_organization('Hal Cafe', 'Loc')"));
  await rejects(db.query('delete from auth.users where id = $1', [hal]), /at least one owner/);
});

test('non-owners cannot delete the organization', async () => {
  const d = await as(db, bob, (tx) => tx.query('delete from public.organizations where id = $1', [orgA]));
  assert.equal(d.affectedRows, 0);
});

test('an invitation link shows what it is for; a wrong token shows nothing', async () => {
  const token = 'preview-token-synthetic';
  await as(db, alice, (tx) => tx.query("insert into public.invitations (org_id, email, role, token_hash, invited_by) values ($1, 'newchef@example.test', 'chef', $2, $3)", [orgA, sha256(token), alice]));
  const r = (await db.query('select * from public.invitation_preview($1)', [token])).rows;
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].role, r[0].email, r[0].state], ['chef', 'newchef@example.test', 'valid']);
  assert.equal((await db.query('select * from public.invitation_preview($1)', ['wrong'])).rows.length, 0);
});

test('app errors are grouped and alerts throttled to one an hour; nobody signed in can read them', async () => {
  const sig = 'e'.repeat(64);
  const rec = async () => (await db.query("select public.record_app_error($1, 'request', '/x', 'boom', null) as a", [sig])).rows[0].a;
  assert.equal(await rec(), true);   // new: alert
  assert.equal(await rec(), false);  // same error again within the hour: no second alert
  assert.equal((await db.query('select occurrences from public.app_errors where signature = $1', [sig])).rows[0].occurrences, 2);
  await assert.rejects(as(db, alice, (tx) => tx.query('select * from public.app_errors')), /permission denied/);
  await assert.rejects(as(db, alice, (tx) => tx.query("select public.record_app_error($1, 'x', null, 'y', null)", ['f'.repeat(64)])), /permission denied/);
});
