[CmdletBinding()]
param (
    [switch]$Start,
    [string]$ValuationPolicyPath
)

$projectRoot = Split-Path -Parent $PSScriptRoot
$previousProvider = $env:TRUSTCAR_CPO_AI_PROVIDER
$previousValuationPolicy = $env:TRUSTCAR_CPO_VALUATION_POLICY_JSON

$policyFile = if ($ValuationPolicyPath) {
    (Resolve-Path -LiteralPath $ValuationPolicyPath -ErrorAction Stop).Path
}

Push-Location -LiteralPath $projectRoot
try {
    $env:TRUSTCAR_CPO_AI_PROVIDER = 'gemini'
    if ($policyFile) {
        $env:TRUSTCAR_CPO_VALUATION_POLICY_JSON = Get-Content -Encoding utf8 -Raw -LiteralPath $policyFile -ErrorAction Stop
    }
    $configurationStatus = @'
import { createConfiguredGeminiValuationAnalysis } from './src/app/customer_cpo/infra/geminiValuationAnalysis.js';
import { createValuationPolicy } from './src/app/customer_cpo/infra/valuationPolicy.js';

const env = process.env;
const status = {
  gemini: createConfiguredGeminiValuationAnalysis(env) !== null,
  mongodbConfigured: Boolean(env.MONGODB_URI?.trim()),
  reefApiKeyConfigured: Boolean(env.TRUSTCAR_CPO_REEFAPI_API_KEY?.trim()),
  conditionPricingConfigured: false,
  marketEnabled: false,
};
try {
  const config = JSON.parse(env.TRUSTCAR_CPO_VALUATION_POLICY_JSON ?? 'null');
  const { pricing } = createValuationPolicy({ config });
  status.conditionPricingConfigured = config.policies.some(policy => Boolean(policy.conditionPricing));
  status.marketEnabled = pricing.market !== null;
} catch {
  // Settings can be absent or invalid. Print only status, never config values.
}
console.log(JSON.stringify(status, null, 2));
if (!Object.values(status).every(Boolean)) process.exitCode = 2;
'@ | node --import dotenv/config --input-type=module -
    $configurationExitCode = $LASTEXITCODE
    $configurationStatus

    if ($configurationExitCode -ne 0) {
        if ($Start) {
            Write-Warning 'Backend chưa khởi động. Hoàn tất các cấu hình đang báo false rồi chạy lại.'
        }
        exit $configurationExitCode
    }

    if ($Start) {
        npm start
        exit $LASTEXITCODE
    }
} finally {
    $env:TRUSTCAR_CPO_AI_PROVIDER = $previousProvider
    $env:TRUSTCAR_CPO_VALUATION_POLICY_JSON = $previousValuationPolicy
    Pop-Location
}
