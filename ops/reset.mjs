import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { current, legacy, definitions, schema } from "../validation/upgrade.mjs";
import { validationDatabaseId } from "../experiments/cloudflare-poc/validation/preflight.mjs";

const e = process.env, account = e.CLOUDFLARE_ACCOUNT_ID, db = e.D1_DATABASE_ID;
const bucket = "luminarte-projects-media", worker = "luminarte-projects", name = "luminarte-projects-db";
const hash = v => createHash("sha256").update(v).digest("hex");
const version = "546f0938f9de97f7dd4a110889f8f74e005ebfcc1e7b72fe494779eb48691d67";
const tables = ["media_gc","media_uploads","project_events","revision_options","revision_assets","assets","project_revisions","projects"];
const state = `json_array(${tables.map(t=>`(SELECT count(*) FROM ${t})`).join(",")},
  (SELECT coalesce(sum(lock_version),0) FROM projects),
  (SELECT coalesce(sum(edit_version),0) FROM project_revisions),
  (SELECT coalesce(sum(version),0) FROM media_uploads),
  (SELECT coalesce(sum(version),0) FROM media_gc),
  (SELECT coalesce(sum(size_bytes),0) FROM assets),
  (SELECT count(*) FROM project_revisions WHERE state='published'),
  (SELECT count(*) FROM project_revisions WHERE state='historical'))`;
const idle = `NOT EXISTS(SELECT 1 FROM media_uploads WHERE status IN ('reserved','uploading','verifying','prepared')
  AND expires_at>unixepoch()) AND NOT EXISTS(SELECT 1 FROM media_uploads WHERE updated_at>unixepoch()-610)`;
const expected = definitions(current);
let phase = "scope";
async function api(path, sql) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/${path}`, {
    headers: { Authorization: `Bearer ${e.CLOUDFLARE_API_TOKEN}`, "Content-Type": "application/json" },
    redirect: "error", ...(sql && {method:"POST",body:JSON.stringify({sql})}) });
  const j = await r.json();
  assert.ok(r.ok && j.success);
  return j.result;
}
async function read(sql) {
  assert.match(sql,/^(SELECT |PRAGMA (quick_check|foreign_key_check)$)/);
  const result = await api(`d1/database/${db}/query`,sql);
  assert.ok(result.length===1 && result[0].success);
  return result[0].results;
}
async function scope() {
  const tip = await fetch(`https://api.github.com/repos/${e.GITHUB_REPOSITORY}/git/ref/heads/refactor/cloudflare`,{
    redirect:"error",headers:{Authorization:`Bearer ${e.GH_TOKEN}`}});
  assert.ok(tip.ok && (await tip.json()).object.sha===e.GITHUB_SHA);
  const info=await api(`d1/database/${db}`);
  assert.ok(info.uuid===db && info.name===name && info.version==="production");
  const path=`workers/scripts/${worker}`;
  const {bindings}=await api(`${path}/settings`);
  assert.deepEqual(bindings.filter(b=>b.type==="d1").map(b=>b.id),[db]);
  assert.deepEqual(bindings.filter(b=>b.type==="r2_bucket").map(b=>b.bucket_name),[bucket]);
  const {versions}=(await api(`${path}/deployments`)).deployments[0];
  assert.ok(versions.length===1 && versions[0].percentage===100 && hash(versions[0].version_id)===version);
}
async function check() {
  assert.deepEqual(await read(schema),expected);
  assert.deepEqual((await read("SELECT name FROM d1_migrations ORDER BY id")).map(r=>r.name),[...legacy,...current]);
  assert.deepEqual(await read("PRAGMA quick_check"),[{quick_check:"ok"}]);
  assert.deepEqual(await read("PRAGMA foreign_key_check"),[]);
  const admins=await read("SELECT id,subject FROM active_google WHERE role='admin' ORDER BY id");
  assert.equal(admins.length,1);
  return hash(JSON.stringify(admins));
}
const child={PATH:e.PATH,HOME:e.HOME,CI:"1",WRANGLER_SEND_METRICS:"false"};
function s3(path, method="GET") {
  const result=spawnSync("curl",["-q","-fsS","--max-time","45","--aws-sigv4","aws:amz:auto:s3",
    "--header",`x-amz-content-sha256: ${hash("")}`,"--config","-","-X",method,
    `https://${account}.r2.cloudflarestorage.com/${bucket}${path}`],{
    input:`user = "${e.MEDIA_ACCESS_ID}:${e.MEDIA_ACCESS_SECRET}"\n`,encoding:"utf8",env:child});
  assert.equal(result.status,0);
  return result.stdout;
}
function list(multipart) {
  const xml=s3(multipart?"?uploads":"?list-type=2");
  const parsed=spawnSync("python3",["-c",`import xml.etree.ElementTree as E,sys,json
r=E.fromstring(sys.stdin.read())
for x in r.iter(): x.tag=x.tag.split('}')[-1]
assert r.tag=='${multipart?"ListMultipartUploadsResult":"ListBucketResult"}' and r.findtext('${multipart?"Bucket":"Name"}')=='luminarte-projects-media'
assert r.findtext('IsTruncated')=='false'
items=[{x.tag:x.text for x in row} for row in r if row.tag in ['Contents','Upload']]
assert int(r.findtext('KeyCount',len(items)))==len(items)
print(json.dumps(items))`],{input:xml,encoding:"utf8",env:child});
  assert.equal(parsed.status,0);
  return JSON.parse(parsed.stdout).map(({Key,ETag,Size,UploadId})=>{
    assert.match(Key,/^(pending\/[a-f0-9-]{36}|projects\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp|mp4|glb|usdz))$/);
    if(multipart)assert.ok(UploadId && Key.startsWith("pending/"));
    else assert.ok(ETag && Number.isSafeInteger(Number(Size)));
    return [Key,ETag,Size,UploadId];
  }).sort();
}
function sqlFor(snapshot) {
  assert.match(snapshot,/^\[\d+(,\d+)*\]$/);
  const guards=["options_delete","media_delete","revision_keep"];
  return ["CREATE TABLE reset_guard(ok INTEGER NOT NULL CHECK(ok=1))",
    `INSERT INTO reset_guard SELECT ${state}='${snapshot}' AND ${idle} AND
     (SELECT count(*) FROM active_google WHERE role='admin')=1 AND (SELECT count(*) FROM d1_migrations)=10`,
    ...guards.map(g=>`DROP TRIGGER ${g}`), ...tables.map(t=>`DELETE FROM ${t}`),
    ...guards.map(g=>expected.find(x=>x.name===g).sql),
    `INSERT INTO reset_guard SELECT ${tables.map(t=>`NOT EXISTS(SELECT 1 FROM ${t})`).join(" AND ")}
      AND (SELECT count(*) FROM active_google WHERE role='admin')=1 AND (SELECT count(*) FROM sqlite_schema WHERE type='trigger')=25`,
    "DROP TABLE reset_guard"].map(x=>x.replace(/;?$/,";")).join("\n")+"\n";
}
try {
  assert.ok(e.GITHUB_REPOSITORY==="isravazquez/luminarte-projects" && e.GITHUB_REF==="refs/heads/refactor/cloudflare" &&
    e.GITHUB_EVENT_NAME==="workflow_dispatch" && e.GITHUB_RUN_ATTEMPT==="1" && e.GITHUB_ACTOR==="isravazquez" &&
    e.GITHUB_TRIGGERING_ACTOR===e.GITHUB_ACTOR && db===validationDatabaseId && /^[a-f0-9]{32}$/.test(account) &&
    /^[a-zA-Z0-9]+$/.test(e.MEDIA_ACCESS_ID) && /^[a-zA-Z0-9+/=_-]+$/.test(e.MEDIA_ACCESS_SECRET));
  await scope();
  phase="D1";
  const admin=await check();
  const [before]=await read(`SELECT ${state} AS counts,${idle} AS idle,unixepoch() AS utc`);
  console.log("D1",before.counts,"idle",before.idle);
  phase="R2 objects";
  const objects=list(false);
  console.log("R2 objects",objects.length,"bytes",objects.reduce((n,r)=>n+Number(r[2]),0));
  phase="R2 multipart";
  const parts=list(true);
  console.log("Multipart",parts.length);
  const fingerprint=hash(JSON.stringify([admin,before.counts,objects,parts]));
  if(e.RESET_ONCE==="plan") console.log("Plan",fingerprint);
  else {
    phase="confirmation";
    assert.equal(e.RESET_ONCE,`reset:${e.GITHUB_SHA}:${fingerprint}`);
    const counts=JSON.parse(before.counts);
    assert.ok(before.idle===1 && counts[7]===3 && counts[5]===12 && counts[13]===2 && counts[14]===4);
    const config=join(e.RUNNER_TEMP,"reset.json"), file=join(e.RUNNER_TEMP,"reset.sql");
    writeFileSync(config,JSON.stringify({name:worker,account_id:account,d1_databases:[{binding:"DB",database_name:name,database_id:db}]}),{flag:"wx"});
    writeFileSync(file,sqlFor(before.counts),{flag:"wx"});
    phase="Time Travel";
    const timestamp=new Date(before.utc*1000).toISOString();
    const lookup=async()=> (await api(`d1/database/${db}/time_travel/bookmark?timestamp=${encodeURIComponent(timestamp)}`)).bookmark;
    const mark=await lookup();
    assert.ok(/^(?:[0-9a-f]{8}-){3}[0-9a-f]{32}$/i.test(mark) && mark===await lookup());
    console.log("Time Travel UTC",timestamp,"digest",hash(mark));
    await scope();
    assert.deepEqual(list(false),objects);
    assert.deepEqual(list(true),parts);
    phase="D1 atomic reset";
    const result=spawnSync("node_modules/.bin/wrangler",["d1","execute",name,"--remote","--yes","--file",file,"--config",config],
      {stdio:"ignore",env:{...child,CLOUDFLARE_API_TOKEN:e.CLOUDFLARE_API_TOKEN,CLOUDFLARE_ACCOUNT_ID:account}});
    assert.equal(result.status,0);
    const verify=async()=>{
      assert.equal(await check(),admin);
      assert.ok(JSON.parse((await read(`SELECT ${state} AS counts`))[0].counts).every(n=>n===0));
    };
    phase="verify D1";
    await verify();
    console.log("D1 empty, identity, schema and migration history intact");
    phase="R2";
    assert.deepEqual(list(false),objects);
    assert.deepEqual(list(true),parts);
    for(const [key,,,id] of parts)s3(`/${key}?uploadId=${encodeURIComponent(id)}`,"DELETE");
    for(const [key] of objects)s3(`/${key}`,"DELETE");
    phase="verify final";
    assert.deepEqual(list(false),[]);
    assert.deepEqual(list(true),[]);
    await verify();
    await scope();
    console.log("OK · zero projects, revisions, media, reservations, objects and multipart uploads");
  }
} catch (err) {
  console.error("Stopped:",phase,err.stack?.match(/reset\.mjs:\d+/)?.[0]);
  process.exitCode=1;
}
