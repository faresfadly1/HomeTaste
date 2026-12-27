// Checks that personal IDs, sign-in links and codes never leave the backend.
// Runs the server with invented accounts and a temporary JSON database.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import crypto from "node:crypto";

const root = process.cwd();
const oldId = "98765432109";
const password = "PrivacyPass123!";
const secretFields = /nationalId|national_id|passwordHash|pendingEmailVerificationUrl|pendingPasswordResetUrl|pendingPhoneCode|verificationUrl|resetUrl|"code":"\d{6}"/;
const clean = { SUPABASE_URL: "", SUPABASE_SECRET_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "", NODE_ENV: "", RENDER: "", RAILWAY_ENVIRONMENT: "", RAILWAY_PUBLIC_DOMAIN: "", HOMETASTE_DEV_AUTH_LINKS: "", HOMETASTE_DISABLE_SUPABASE: "1", SEED_OWNER_EMAIL: "owner@hometaste.test", SEED_OWNER_PASSWORD: password };

let failures = 0;
function check(condition, message) {
  if (!condition) failures += 1;
  console.log(`${condition ? "OK  " : "FAIL"} ${message}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function withServer(env, run) {
  const dataDir = await mkdtemp(path.join(tmpdir(), "hometaste-privacy-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const start = async () => {
    const child = spawn(process.execPath, ["server.js"], { cwd: root, stdio: "ignore", env: { ...process.env, ...clean, ...env, PORT: String(port), HOMETASTE_DATA_DIR: dataDir } });
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (await fetch(`${base}/api/health`).then((res) => res.ok, () => false)) return child;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    child.kill();
    throw new Error("The test server did not start.");
  };
  const stop = (child) => new Promise((resolve) => { child.once("exit", resolve); child.kill(); });
  const call = async (method, route, body, token) => {
    const res = await fetch(`${base}${route}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) };
  };
  let child = await start();
  const restart = async (edit) => {
    await stop(child);
    const file = path.join(dataDir, "db.json");
    const db = JSON.parse(await readFile(file, "utf8"));
    edit(db);
    await writeFile(file, JSON.stringify(db));
    child = await start();
  };
  const stored = () => readFile(path.join(dataDir, "db.json"), "utf8");
  try {
    await run({ call, restart, stored });
  } finally {
    await stop(child);
    await rm(dataDir, { recursive: true, force: true });
  }
}

const person = (name) => ({ name, email: `${name}@hometaste.test`, password, phone: "+90 555 000 0000", country: "TR" });

console.log("Default server");
await withServer({}, async ({ call, restart, stored }) => {
  const signup = await call("POST", "/api/auth/signup", person("ayse"));
  check(signup.status === 201, "sign-up for Turkey works without a national ID");
  check(!secretFields.test(signup.text), "sign-up returns no confirmation link or private field");
  const oldClient = await call("POST", "/api/auth/signup", { ...person("bora"), nationalId: oldId });
  check(oldClient.status === 201 && !oldClient.text.includes(oldId), "an ID sent by an old page is not returned");
  check(!(await stored()).includes(oldId), "an ID sent by an old page is not stored");

  // A database from before this change still holds IDs in both old places.
  await restart((db) => {
    for (const user of db.users) {
      user.nationalId = oldId;
      user.authMeta = { ...(user.authMeta || {}), nationalId: oldId, providerId: "provider-secret", locationLabel: "Moda" };
      user.pendingPasswordResetUrl = "https://example.test/?reset=old";
      user.pendingPhoneCode = "123456";
      user.internalNote = "must stay on the server";
    }
  });
  const login = await call("POST", "/api/auth/login", { email: "ayse@hometaste.test", password });
  const own = await call("GET", "/api/state", null, login.body.token);
  const owner = await call("POST", "/api/auth/login", { email: "owner@hometaste.test", password });
  const admin = await call("GET", "/api/state", null, owner.body.token);
  const market = await call("GET", "/api/marketplace");
  check(login.status === 200 && owner.status === 200, "customer and admin can still sign in");
  check(own.body.user?.authMeta?.locationLabel === "Moda", "the saved address still reaches its owner");
  check(admin.body.users?.length === 3 && admin.body.users.every((user) => user.email && user.role), "admin still sees the user list");
  for (const [name, answer] of Object.entries({ login, own, owner, admin, market })) {
    const leak = secretFields.test(answer.text) || [oldId, "provider-secret", "internalNote"].some((value) => answer.text.includes(value));
    check(!leak, `${name} answer contains no ID, link, code or unknown field`);
  }
  check(!(await stored()).includes(oldId), "old IDs are removed when the database is saved");

  const known = await call("POST", "/api/auth/password/request", { email: "ayse@hometaste.test" });
  const unknown = await call("POST", "/api/auth/password/request", { email: "nobody@hometaste.test" });
  check(!secretFields.test(known.text) && !/reset=/.test(known.text), "password reset never returns the reset link");
  check(known.status === unknown.status && known.text === unknown.text, "password reset does not reveal which emails exist");
  const confirmKnown = await call("POST", "/api/auth/verify-email/request", { email: "ayse@hometaste.test" });
  const confirmUnknown = await call("POST", "/api/auth/verify-email/request", { email: "nobody@hometaste.test" });
  check(!/verify=/.test(confirmKnown.text), "email confirmation never returns the link");
  check(confirmKnown.status === confirmUnknown.status && confirmKnown.text === confirmUnknown.text, "email confirmation does not reveal which emails exist");
  const phone = await call("POST", "/api/auth/phone/request", { phone: "+90 555 000 0001" }, login.body.token);
  check(!/\d{6}/.test(JSON.stringify({ ...phone.body, phone: "" })), "phone confirmation never returns the code");
  check([known, confirmKnown, phone].every((answer) => answer.status === 501 && /not configured/.test(answer.body.error)), "without a delivery service the answer says so");
});

console.log("Hosted server with the development setting switched on by mistake");
for (const host of [{ RENDER: "true" }, { RAILWAY_ENVIRONMENT: "production" }, { NODE_ENV: "production" }]) {
  await withServer({ ...host, HOMETASTE_DEV_AUTH_LINKS: "true" }, async ({ call }) => {
    const signup = await call("POST", "/api/auth/signup", person("cem"));
    const reset = await call("POST", "/api/auth/password/request", { email: "cem@hometaste.test" });
    check(signup.status === 201 && !secretFields.test(signup.text) && reset.status === 501, `${Object.keys(host)[0]}: links stay private`);
  });
}

console.log("Local development mode");
await withServer({ HOMETASTE_DEV_AUTH_LINKS: "true" }, async ({ call }) => {
  const signup = await call("POST", "/api/auth/signup", person("deniz"));
  const verify = new URL(signup.body.verificationUrl || "http://missing").searchParams.get("verify");
  check((await call("POST", "/api/auth/verify-email/confirm", { token: verify })).status === 200, "email confirmation works");
  const reset = await call("POST", "/api/auth/password/request", { email: "deniz@hometaste.test" });
  const token = new URL(reset.body.resetUrl || "http://missing").searchParams.get("reset");
  check((await call("POST", "/api/auth/password/reset", { token, newPassword: "NewPrivacy123!" })).status === 200, "password reset works");
  const login = await call("POST", "/api/auth/login", { email: "deniz@hometaste.test", password: "NewPrivacy123!" });
  const phone = await call("POST", "/api/auth/phone/request", { phone: "+90 555 000 0002" }, login.body.token);
  const confirmed = await call("POST", "/api/auth/phone/confirm", { code: phone.body.code }, login.body.token);
  check(confirmed.status === 200 && confirmed.body.state.user.phoneVerified && confirmed.body.state.user.emailVerified, "phone confirmation works");
});

console.log("Supabase mode with a fake local database");
const salt = "privacy-salt";
const row = (name) => ({ id: `usr_${name}`, name, email: `${name}@hometaste.test`, password_hash: passwordHash, role: "customer", city: "Istanbul", country: "TR", phone: "", national_id: oldId, email_verified: false, phone_verified: false, auth_provider: "password", auth_meta: { nationalId: oldId, providerId: "provider-secret", locationLabel: "Moda" }, created_at: new Date().toISOString() });
const passwordHash = `${salt}:${crypto.scryptSync(password, salt, 64).toString("hex")}`;
const writes = [];
const fake = http.createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const url = new URL(req.url, "http://localhost");
  if (req.method !== "GET" && text) writes.push({ table: url.pathname.split("/").pop(), text });
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(req.method === "GET" && url.pathname.endsWith("/app_users") ? [row("elif")] : []));
});
await new Promise((resolve) => fake.listen(0, "127.0.0.1", resolve));
await withServer({ HOMETASTE_DISABLE_SUPABASE: "", SUPABASE_URL: `http://127.0.0.1:${fake.address().port}`, SUPABASE_SECRET_KEY: "fake-key" }, async ({ call }) => {
  const login = await call("POST", "/api/auth/login", { email: "elif@hometaste.test", password });
  check(login.status === 200, "sign-in works");
  const signup = await call("POST", "/api/auth/signup", { ...person("fatma"), nationalId: oldId });
  check(signup.status === 201, "sign-up works");
  for (const [name, answer] of Object.entries({ login, signup })) {
    check(![oldId, "provider-secret"].some((value) => answer.text.includes(value)) && !secretFields.test(answer.text), `${name} answer contains no ID, link or code`);
  }
  await new Promise((resolve) => setTimeout(resolve, 1500));
});
fake.close();
const userWrites = writes.filter((write) => write.table === "app_users");
check(userWrites.some((write) => write.text.includes("fatma@")), "users are saved");
check(writes.every((write) => !write.text.includes(oldId) && !write.text.includes("national_id")), "no national ID is sent to the database");

const [server, page, copy, schema] = await Promise.all(["server.js", "public/app.js", "app.js", "supabase/schema.sql"].map((file) => readFile(path.join(root, file), "utf8")));
check(!/bootstrapDriver/i.test(server) && !/(emailHash|passwordHash):\s*"[a-f0-9]{64}"/.test(server), "no account is built into the server code");
check(!/nationalId|Kimlik/.test(page) && page === copy, "the page does not ask for or show a national ID");
check(!/national_id/.test(schema), "new databases have no national ID column");

if (failures) {
  console.error(`Privacy check failed: ${failures} problem(s).`);
  process.exit(1);
}
console.log("Privacy check passed.");
