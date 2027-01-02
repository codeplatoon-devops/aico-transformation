#!/usr/bin/env node
/**
 * Post-`cdk synth` checks on AicoTransformationBackend template.
 * Catches Cognito SPA client OAuth misconfiguration that CloudFormation rejects at deploy.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const templatePath = join(import.meta.dirname, "../cdk.out/AicoTransformationBackend.template.json");

let template;
try {
  template = JSON.parse(readFileSync(templatePath, "utf8"));
} catch (err) {
  console.error("assert-synth: run `cdk synth` first — could not read template:", err.message);
  process.exit(1);
}

const clients = Object.entries(template.Resources ?? {}).filter(
  ([, r]) => r.Type === "AWS::Cognito::UserPoolClient",
);

if (clients.length === 0) {
  console.error("assert-synth: no AWS::Cognito::UserPoolClient in template");
  process.exit(1);
}

let failed = false;
for (const [logicalId, res] of clients) {
  const p = res.Properties ?? {};
  const oauthEnabled = p.AllowedOAuthFlowsUserPoolClient === true;
  const flows = p.AllowedOAuthFlows ?? [];
  const scopes = p.AllowedOAuthScopes ?? [];

  if (oauthEnabled && (flows.length === 0 || scopes.length === 0)) {
    console.error(
      `assert-synth: ${logicalId} has AllowedOAuthFlowsUserPoolClient=true but empty OAuth flows/scopes (deploy will fail)`,
    );
    failed = true;
  }

  if (p.ClientName === "aico-portal-spa" && p.AllowedOAuthFlowsUserPoolClient !== false) {
    console.error(
      `assert-synth: portal SPA client must set AllowedOAuthFlowsUserPoolClient=false (got ${JSON.stringify(p.AllowedOAuthFlowsUserPoolClient)})`,
    );
    failed = true;
  }
}

const pools = Object.entries(template.Resources ?? {}).filter(
  ([, r]) => r.Type === "AWS::Cognito::UserPool",
);
if (pools.length === 0) {
  console.error("assert-synth: no AWS::Cognito::UserPool in template");
  failed = true;
}
for (const [logicalId, res] of pools) {
  const admin = res.Properties?.AdminCreateUserConfig ?? {};
  const invite = admin.InviteMessageTemplate ?? {};
  if (admin.AllowAdminCreateUserOnly !== true) {
    console.error(`${logicalId}: staff user pool must be admin-create only`);
    failed = true;
  }
  if (
    !invite.EmailSubject ||
    !invite.EmailMessage?.includes("{username}") ||
    !invite.EmailMessage?.includes("{####}")
  ) {
    console.error(`${logicalId}: staff user pool needs a custom invitation email template`);
    failed = true;
  }
}

if (failed) {
  process.exit(1);
}

console.log("assert-synth: Cognito user pool client OAuth settings OK");