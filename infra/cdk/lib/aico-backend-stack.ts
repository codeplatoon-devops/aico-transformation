import { execSync } from "node:child_process";
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as cdk from "aws-cdk-lib";
import {
  CorsHttpMethod,
  HttpApi,
  HttpMethod,
} from "aws-cdk-lib/aws-apigatewayv2";
import { HttpUserPoolAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import type { CfnStage } from "aws-cdk-lib/aws-apigatewayv2";
import type { Construct } from "constructs";
import { grantBedrockGrokConverse } from "./bedrock-grok-permissions.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "../../..");

const DEFAULT_BEDROCK_MODEL_ID = "us.xai.grok-4.7";

export class AicoBackendStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const corsOrigins =
      (this.node.tryGetContext("corsOrigins") as string | undefined)
        ?.split(",")
        .map((s) => s.trim())
        .filter(Boolean) ?? [
        "http://localhost:5173",
        "http://localhost:4173",
        "https://preview-5cg6--aico-transformation-36y9s9.amplify.app",
        "https://aico-transformation-36y9s9.amplify.app",
      ];

    const bedrockModelId =
      process.env.BEDROCK_MODEL_ID ??
      process.env.XAI_MODEL ??
      (this.node.tryGetContext("bedrockModelId") as string | undefined) ??
      DEFAULT_BEDROCK_MODEL_ID;

    const userPool = new cognito.UserPool(this, "StaffUserPool", {
      userPoolName: "aico-transformation-staff",
      /** Prototype stack — pool is replaceable; a failed deploy may leave a retained pool in the account until removed manually. */
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      standardAttributes: { email: { required: true, mutable: true } },
      userInvitation: {
        emailSubject: "You're invited to the AICO Transformation portal",
        emailBody: [
          "<p>Hi, Steve McKitrick has invited you to the AICO Transformation portal, the ticket board for the codeplatoon-devops/aico-transformation project.</p>",
          '<p>Sign in at <a href="https://aico-transformation-36y9s9.amplify.app">https://aico-transformation-36y9s9.amplify.app</a></p>',
          "<p>Username: {username}<br>Temporary password: {####}</p>",
          "<p>You'll set your own password the first time you sign in. This temporary password expires in 7 days.</p>",
        ].join(""),
      },
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
      },
    });

    const cfnPool = userPool.node.defaultChild as cognito.CfnUserPool;
    cfnPool.addPropertyOverride(
      "AdminCreateUserConfig.AllowAdminCreateUserOnly",
      true,
    );

    const userPoolClient = userPool.addClient("PortalSpaClient", {
      userPoolClientName: "aico-portal-spa",
      authFlows: { userSrp: true, userPassword: true },
      generateSecret: false,
      preventUserExistenceErrors: true,
    });
    // Amplify Auth uses USER_SRP / USER_PASSWORD — no hosted UI / OAuth redirect.
    const cfnClient = userPoolClient.node.defaultChild as cognito.CfnUserPoolClient;
    cfnClient.allowedOAuthFlowsUserPoolClient = false;

    const codebuddyPackage = join(repoRoot, "packages/codebuddy");
    const lambdaDir = join(repoRoot, "infra/lambda/codebuddy-advise");
    const adviseFn = new lambda.Function(this, "CodebuddyAdviseFn", {
      handler: "handler.handler",
      runtime: lambda.Runtime.PYTHON_3_12,
      // Bedrock reads stop after 22s; the handler returns a JSON timeout error after 25s.
      timeout: cdk.Duration.seconds(28),
      memorySize: 512,
      environment: {
        BEDROCK_MODEL_ID: bedrockModelId,
        CODEBUDDY_PROVIDER: "bedrock",
        ALLOWED_CORS_ORIGINS: corsOrigins.join(","),
      },
      code: lambda.Code.fromAsset(lambdaDir, {
        bundling: {
          image: lambda.Runtime.PYTHON_3_12.bundlingImage,
          command: [
            "bash",
            "-c",
            [
              "pip install -r requirements.txt -t /asset-output",
              "cp -au . /asset-output",
              "mkdir -p /asset-output/packages",
              "cp -au /asset-input/codebuddy /asset-output/packages/codebuddy",
            ].join(" && "),
          ],
          volumes: [
            {
              hostPath: codebuddyPackage,
              containerPath: "/asset-input/codebuddy",
            },
          ],
          local: {
            tryBundle(outputDir: string): boolean {
              const pipTarget = ["pip3", "python3 -m pip"];
              let installed = false;
              for (const pip of pipTarget) {
                try {
                  execSync(`${pip} install -r requirements.txt -t "${outputDir}"`, {
                    cwd: lambdaDir,
                    stdio: "pipe",
                  });
                  installed = true;
                  break;
                } catch {
                  /* try next pip */
                }
              }
              if (!installed) return false;
              cpSync(join(lambdaDir, "handler.py"), join(outputDir, "handler.py"));
              mkdirSync(join(outputDir, "packages"), { recursive: true });
              cpSync(codebuddyPackage, join(outputDir, "packages", "codebuddy"), { recursive: true });
              return true;
            },
          },
        },
      }),
    });

    grantBedrockGrokConverse(adviseFn, { account: this.account, region: this.region });

    const authorizer = new HttpUserPoolAuthorizer("StaffJwtAuthorizer", userPool, {
      userPoolClients: [userPoolClient],
    });

    const integration = new HttpLambdaIntegration("CodebuddyAdviseIntegration", adviseFn, {
      timeout: cdk.Duration.seconds(29),
    });

    const httpApi = new HttpApi(this, "CodebuddyHttpApi", {
      apiName: "aico-codebuddy",
      corsPreflight: {
        allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST, CorsHttpMethod.PATCH, CorsHttpMethod.OPTIONS],
        allowOrigins: corsOrigins,
        allowHeaders: ["Authorization", "Content-Type"],
      },
      createDefaultStage: true,
    });

    httpApi.addRoutes({
      path: "/codebuddy/advise",
      methods: [HttpMethod.POST],
      integration,
      authorizer,
    });

    const githubToken = new secretsmanager.Secret(this, "GitHubIssuesToken", {
      secretName: "aico-transformation/github-token",
      description: "GitHub token for portal issue reads and writes. Replace the placeholder; do not commit a token.",
      secretStringValue: cdk.SecretValue.unsafePlainText("PLACEHOLDER"),
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const issuesFn = new lambda.Function(this, "GitHubIssuesFn", {
      handler: "handler.handler",
      runtime: lambda.Runtime.PYTHON_3_12,
      timeout: cdk.Duration.seconds(20),
      memorySize: 256,
      environment: {
        ALLOWED_CORS_ORIGINS: corsOrigins.join(","),
        GITHUB_REPOSITORY: "codeplatoon-devops/aico-transformation",
        GITHUB_TOKEN_SECRET_ID: githubToken.secretName,
      },
      code: lambda.Code.fromAsset(join(repoRoot, "infra/lambda/github-issues"), {
        // Bundle cryptography (RS256 signing for the Sheets reader) for the function's x86_64 runtime.
        bundling: {
          image: lambda.Runtime.PYTHON_3_12.bundlingImage,
          platform: "linux/amd64",
          command: [
            "bash",
            "-c",
            "pip install -r requirements.txt -t /asset-output/vendor && cp -au . /asset-output && rm -rf /asset-output/vendor/vendor",
          ],
        },
        exclude: ["vendor", "__pycache__", "*.pyc"],
      }),
    });
    githubToken.grantRead(issuesFn);
    // Created outside CDK; import by name so the stored key is never managed or replaced here.
    const sheetsReader = secretsmanager.Secret.fromSecretNameV2(
      this,
      "GoogleSheetsReader",
      "aico-transformation/google-sheets-reader",
    );
    sheetsReader.grantRead(issuesFn);
    issuesFn.addEnvironment("SHEETS_READER_SECRET_ID", "aico-transformation/google-sheets-reader");

    const issuesIntegration = new HttpLambdaIntegration("GitHubIssuesIntegration", issuesFn);
    for (const route of [
      { path: "/issues", methods: [HttpMethod.GET, HttpMethod.POST] },
      { path: "/assignees", methods: [HttpMethod.GET] },
      { path: "/issues/{number}", methods: [HttpMethod.GET, HttpMethod.PATCH] },
      { path: "/issues/{number}/comments", methods: [HttpMethod.POST] },
      { path: "/schedule/instructors", methods: [HttpMethod.GET] },
      { path: "/schedule/instructors/{date}", methods: [HttpMethod.PATCH] },
    ]) {
      httpApi.addRoutes({
        path: route.path,
        methods: route.methods,
        integration: issuesIntegration,
        authorizer,
      });
    }

    new cdk.CfnOutput(this, "GitHubTokenSecretName", {
      value: githubToken.secretName,
      description: "Secrets Manager secret that holds the GitHub token for issue writes",
    });

    const apiBaseUrl = httpApi.url ?? "";

    new cdk.CfnOutput(this, "CognitoUserPoolId", {
      value: userPool.userPoolId,
      exportName: "AicoCognitoUserPoolId",
    });
    new cdk.CfnOutput(this, "CognitoUserPoolClientId", {
      value: userPoolClient.userPoolClientId,
      exportName: "AicoCognitoUserPoolClientId",
    });
    new cdk.CfnOutput(this, "CodeBuddyApiBaseUrl", {
      value: apiBaseUrl.replace(/\/$/, ""),
      exportName: "AicoCodeBuddyApiBaseUrl",
    });
    new cdk.CfnOutput(this, "AwsRegion", {
      value: this.region,
      exportName: "AicoAwsRegion",
    });

    // #23 CodeBuddy AI usage, cost, and latency dashboard + alarms (EMF namespace AICO/CodeBuddy)
    const cbDimensions = { Model: bedrockModelId, Intent: "chat" };
    const cbRequests = new cloudwatch.Metric({
      namespace: "AICO/CodeBuddy",
      metricName: "Requests",
      dimensionsMap: cbDimensions,
      statistic: "Sum",
      period: cdk.Duration.minutes(5),
    });
    const cbErrors = new cloudwatch.Metric({
      namespace: "AICO/CodeBuddy",
      metricName: "Errors",
      dimensionsMap: cbDimensions,
      statistic: "Sum",
      period: cdk.Duration.minutes(5),
    });
    const cbLatencyP95 = new cloudwatch.Metric({
      namespace: "AICO/CodeBuddy",
      metricName: "LatencyMs",
      dimensionsMap: cbDimensions,
      statistic: "p95",
      period: cdk.Duration.minutes(5),
    });
    const cbInputTokens = new cloudwatch.Metric({
      namespace: "AICO/CodeBuddy",
      metricName: "InputTokens",
      dimensionsMap: cbDimensions,
      statistic: "Sum",
      period: cdk.Duration.minutes(5),
    });
    const cbOutputTokens = new cloudwatch.Metric({
      namespace: "AICO/CodeBuddy",
      metricName: "OutputTokens",
      dimensionsMap: cbDimensions,
      statistic: "Sum",
      period: cdk.Duration.minutes(5),
    });
    const cbCostUsd = new cloudwatch.Metric({
      namespace: "AICO/CodeBuddy",
      metricName: "EstimatedCostUsd",
      dimensionsMap: cbDimensions,
      statistic: "Sum",
      period: cdk.Duration.hours(1),
    });

    new cloudwatch.Alarm(this, "CodeBuddyChatErrorsAlarm", {
      alarmName: "aico-codebuddy-chat-errors",
      metric: cbErrors,
      threshold: 5,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: "CodeBuddy chat requests returned 5+ errors in 5 minutes",
    });

    new cloudwatch.Alarm(this, "CodeBuddyChatLatencyAlarm", {
      alarmName: "aico-codebuddy-chat-latency-p95",
      metric: cbLatencyP95,
      threshold: 18000,
      evaluationPeriods: 2,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: "CodeBuddy chat p95 latency exceeded 18s across two 5-minute windows",
    });

    const usageDashboard = new cloudwatch.Dashboard(this, "CodeBuddyUsageDashboard", {
      dashboardName: "AicoCodeBuddyUsage",
    });
    usageDashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: "CodeBuddy Requests & Errors (5m)",
        left: [cbRequests, cbErrors],
        width: 12,
      }),
      new cloudwatch.GraphWidget({
        title: "CodeBuddy Latency p95 (ms)",
        left: [cbLatencyP95],
        width: 12,
      }),
      new cloudwatch.GraphWidget({
        title: "CodeBuddy Tokens (5m)",
        left: [cbInputTokens, cbOutputTokens],
        width: 12,
      }),
      new cloudwatch.GraphWidget({
        title: "CodeBuddy Estimated Cost USD (1h)",
        left: [cbCostUsd],
        width: 12,
      }),
    );

    new cdk.CfnOutput(this, "CodeBuddyUsageDashboardName", {
      value: usageDashboard.dashboardName,
      description: "CloudWatch dashboard for CodeBuddy token usage, cost, and latency",
    });


    // #13 API + Lambda observability: access logs, alarms, dashboard, SNS email
    const accessLogGroup = new logs.LogGroup(this, "ApiAccessLogs", {
      logGroupName: "/aico/api-gateway/aico-codebuddy-access",
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    accessLogGroup.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [new iam.ServicePrincipal("apigateway.amazonaws.com")],
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [accessLogGroup.logGroupArn],
      }),
    );
    const defaultStage = httpApi.defaultStage?.node.defaultChild as CfnStage | undefined;
    if (!defaultStage) {
      throw new Error("HTTP API default stage is required for access logs.");
    }
    defaultStage.accessLogSettings = {
      destinationArn: accessLogGroup.logGroupArn,
      format: JSON.stringify({
        requestId: "$context.requestId",
        requestTime: "$context.requestTime",
        httpMethod: "$context.httpMethod",
        routeKey: "$context.routeKey",
        path: "$context.path",
        status: "$context.status",
        responseLength: "$context.responseLength",
        integrationError: "$context.integrationErrorMessage",
        authorizerError: "$context.authorizer.error",
      }),
    };

    const alertTopic = new sns.Topic(this, "OpsAlertTopic", {
      topicName: "aico-transformation-ops-alerts",
      displayName: "AICO Transformation ops alerts",
    });
    alertTopic.addSubscription(new subscriptions.EmailSubscription("bigessfour@gmail.com"));
    const alertAction = new cwActions.SnsAction(alertTopic);

    const alarmDefaults = {
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    };
    const issuesErrors = new cloudwatch.Alarm(this, "GitHubIssuesErrorsAlarm", {
      ...alarmDefaults,
      alarmName: "aico-github-issues-errors",
      metric: issuesFn.metricErrors({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
      threshold: 1,
      alarmDescription: "GitHub issues Lambda reported one or more errors in 5 minutes",
    });
    const issuesThrottles = new cloudwatch.Alarm(this, "GitHubIssuesThrottlesAlarm", {
      ...alarmDefaults,
      alarmName: "aico-github-issues-throttles",
      metric: issuesFn.metricThrottles({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
      threshold: 1,
      alarmDescription: "GitHub issues Lambda was throttled in 5 minutes",
    });
    const adviseErrors = new cloudwatch.Alarm(this, "CodebuddyAdviseErrorsAlarm", {
      ...alarmDefaults,
      alarmName: "aico-codebuddy-advise-errors",
      metric: adviseFn.metricErrors({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
      threshold: 1,
      alarmDescription: "CodeBuddy advise Lambda reported one or more errors in 5 minutes",
    });
    const adviseThrottles = new cloudwatch.Alarm(this, "CodebuddyAdviseThrottlesAlarm", {
      ...alarmDefaults,
      alarmName: "aico-codebuddy-advise-throttles",
      metric: adviseFn.metricThrottles({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
      threshold: 1,
      alarmDescription: "CodeBuddy advise Lambda was throttled in 5 minutes",
    });
    const api5xx = new cloudwatch.Alarm(this, "Api5xxAlarm", {
      ...alarmDefaults,
      alarmName: "aico-api-5xx",
      metric: httpApi.metricServerError({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
      threshold: 1,
      alarmDescription: "aico-codebuddy HTTP API returned one or more 5xx responses in 5 minutes",
    });
    for (const alarm of [issuesErrors, issuesThrottles, adviseErrors, adviseThrottles, api5xx]) {
      alarm.addAlarmAction(alertAction);
    }

    const opsDashboard = new cloudwatch.Dashboard(this, "ApiLambdaDashboard", {
      dashboardName: "AicoApiLambdaObservability",
    });
    opsDashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: "API requests, 4xx, 5xx (5m)",
        left: [
          httpApi.metricCount({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
          httpApi.metricClientError({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
          httpApi.metricServerError({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
        ],
        width: 12,
      }),
      new cloudwatch.GraphWidget({
        title: "API latency p95 (ms)",
        left: [httpApi.metricLatency({ period: cdk.Duration.minutes(5), statistic: "p95" })],
        width: 12,
      }),
      new cloudwatch.GraphWidget({
        title: "Lambda errors and throttles (5m)",
        left: [
          issuesFn.metricErrors({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
          issuesFn.metricThrottles({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
          adviseFn.metricErrors({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
          adviseFn.metricThrottles({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
        ],
        width: 12,
      }),
      new cloudwatch.GraphWidget({
        title: "Lambda invocations and duration p95 (5m)",
        left: [
          issuesFn.metricInvocations({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
          adviseFn.metricInvocations({ period: cdk.Duration.minutes(5), statistic: "Sum" }),
        ],
        right: [
          issuesFn.metricDuration({ period: cdk.Duration.minutes(5), statistic: "p95" }),
          adviseFn.metricDuration({ period: cdk.Duration.minutes(5), statistic: "p95" }),
        ],
        width: 12,
      }),
      new cloudwatch.AlarmStatusWidget({
        title: "Alarm status",
        alarms: [api5xx, issuesErrors, issuesThrottles, adviseErrors, adviseThrottles],
        width: 24,
      }),
    );

    new cdk.CfnOutput(this, "ApiAccessLogGroupName", { value: accessLogGroup.logGroupName });
    new cdk.CfnOutput(this, "OpsAlertTopicArn", { value: alertTopic.topicArn });
    new cdk.CfnOutput(this, "ApiLambdaDashboardName", { value: opsDashboard.dashboardName });

    new cdk.CfnOutput(this, "BedrockModelId", {
      value: bedrockModelId,
      description: "Bedrock inference profile used by CodeBuddy Lambda (override via CDK context bedrockModelId)",
    });
  }
}