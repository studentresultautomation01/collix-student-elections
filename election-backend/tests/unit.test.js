/** Unit checks that need no database: session tokens, Collix password format, status rule, time zone. */
const assert = require("assert"), crypto = require("crypto");
Object.assign(process.env, { DB_HOST: "127.0.0.1", DB_PORT: "1", DB_USER: "election_app", DB_PASSWORD: "unused", DB_NAME: "collix_elections",
  COLLIX_DB_NAME: "collix_test", TOKEN_SECRET: crypto.randomBytes(32).toString("hex"), DB_POOL_WARM: "0" });
const auth = require("../src/services/authService");
const { _internals: el } = require("../src/services/electionService");
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log("  ok  " + name); };
(async () => {
  await t("a token is accepted; a changed, random or expired token is refused", () => {
    const { token } = auth.issueToken({ id: 7 });
    assert.strictEqual(auth.readToken(token).sub, 7);
    const [p, s] = token.split(".");
    const other = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url")), sub: 1 })).toString("base64url");
    assert.strictEqual(auth.readToken(`${other}.${s}`), null);
    assert.strictEqual(auth.readToken(crypto.randomBytes(24).toString("hex")), null);
    const old = Buffer.from(JSON.stringify({ sub: 7, jti: "x", exp: Date.now() - 1, aud: "collix-elections" })).toString("base64url");
    assert.strictEqual(auth.readToken(`${old}.${crypto.createHmac("sha256", process.env.TOKEN_SECRET).update(old).digest("base64url")}`), null);
  });
  await t("logout revokes the token", () => { const { token } = auth.issueToken({ id: 8 }); auth.revokeToken(token); assert.strictEqual(auth.readToken(token), null); });
  await t("passwords: Collix scrypt 'salt:hash' format is verified; wrong or empty is refused", async () => {
    const salt = crypto.randomBytes(16).toString("hex"); const stored = `${salt}:${crypto.scryptSync("Student#2026", salt, 64).toString("hex")}`;
    assert.strictEqual(await auth._verifyPassword("Student#2026", stored), true);
    assert.strictEqual(await auth._verifyPassword("student#2026", stored), false);
    assert.strictEqual(await auth._verifyPassword("x", null), false);
  });
  await t("account status: same rule as Collix", () => {
    for (const v of ["ACTIVE", "active", "", null]) assert.strictEqual(auth.isActive(v), true, String(v));
    for (const v of ["INACTIVE", "Not Active", "blocked", 0, "0"]) assert.strictEqual(auth.isActive(v), false, String(v));
  });
  await t("time zone: 09:30 Asia/Kolkata <-> 04:00 UTC", () => {
    assert.strictEqual(el.localToUtc("2026-12-20T09:30").toISOString(), "2026-12-20T04:00:00.000Z");
    assert.strictEqual(el.utcToLocalInput(new Date("2026-12-20T04:00:00Z")), "2026-12-20T09:30");
  });
  console.log(`All ${n} checks passed.`);
  process.exit(0);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
