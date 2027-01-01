import assert from "node:assert/strict";
import { validationDatabaseId } from "./config.mjs";

export const baseline = "b8eddd2e-49a4-42cf-8936-01ad0dcb0353";

// El formulario predeterminado nunca autoriza escrituras.
export function intent(env) {
  assert.ok(env.GITHUB_ACTIONS === "true" && env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
    env.GITHUB_REPOSITORY === "isravazquez/luminarte-projects" &&
    ["refactor/cloudflare", "main"].includes(env.RELEASE_BRANCH) &&
    env.GITHUB_REF === `refs/heads/${env.RELEASE_BRANCH}` && env.RELEASE_ENVIRONMENT === "cloudflare-validation");
  assert.ok(env.WORKERS_SUBDOMAIN === "luminarte" &&
    env.D1_DATABASE_ID === validationDatabaseId);
  const sha = env.GITHUB_SHA;
  assert.ok(/^[a-f0-9]{40}$/.test(sha) && env.FULL_CI_SHA === sha);
  assert.ok(!env.VALIDATION_OPERATION, "Retirar autorizaciones heredadas");
  if (!env.CONFIRM_INTEGRATION) return "preflight";
  assert.ok(env.GITHUB_RUN_ATTEMPT === "1" && env.GITHUB_ACTOR === "isravazquez" &&
    env.GITHUB_TRIGGERING_ACTOR === env.GITHUB_ACTOR &&
    env.CONFIRM_INTEGRATION.startsWith(`deploy:${sha}:`) &&
    /^[a-f0-9]{64}$/.test(env.CONFIRM_INTEGRATION.split(":")[2]) &&
    env.CONFIRM_INTEGRATION.split(":").length === 3);
  return "deploy";
}

export function preflight(env) {
  assert.ok(intent(env) === "preflight");
  console.log("Preflight local: rama, entorno, CI completa e ID de D1 verificados. Sin acceso remoto.");
}
