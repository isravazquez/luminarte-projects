import assert from "node:assert/strict";
import { validationDatabaseId } from "../experiments/cloudflare-poc/validation/preflight.mjs";

export const baseline = "b8eddd2e-49a4-42cf-8936-01ad0dcb0353";

// Un permiso válido identifica una intención; nunca ejecuta la operación.
export function intent(env) {
  assert.ok(env.GITHUB_ACTIONS === "true" && env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
    env.GITHUB_REPOSITORY === "isravazquez/luminarte-projects" &&
    env.GITHUB_REF === "refs/heads/refactor/cloudflare" && env.RELEASE_ENVIRONMENT === "cloudflare-validation");
  assert.ok(env.INITIALIZE_D1 === "false" && env.WORKERS_SUBDOMAIN === "luminarte" &&
    env.D1_DATABASE_ID === validationDatabaseId);
  const sha = env.GITHUB_SHA;
  assert.ok(/^[a-f0-9]{40}$/.test(sha) && env.FULL_CI_SHA === sha);
  if (!env.VALIDATION_OPERATION) return "preflight";
  const [action, run, commit, version, ...extra] = env.VALIDATION_OPERATION.split(":");
  assert.ok(["verify-schema", "verify-identity", "verify-storage", "migrate-app", "transfer-identity",
    "deploy-validation", "smoke", "recover-worker"].includes(action));
  assert.ok(!extra.length && env.GITHUB_RUN_ATTEMPT === "1" && /^[1-9]\d*$/.test(run) &&
    run === env.GITHUB_RUN_NUMBER && commit === sha && version === env.ACTIVE_VERSION &&
    /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(version));
  assert.ok(action === "recover-worker" ? version !== baseline : action === "smoke" || version === baseline);
  return action;
}

export function preflight(env) {
  assert.ok(intent(env) === "preflight", "7H.3: operaciones remotas bloqueadas");
  console.log("Preflight local: rama, entorno, CI completa y D1 de origen verificados. Sin acceso remoto.");
}
