# Deployment guide

## Phase 4.5.2A Equipment Analytics owner verification

Phase 4.5.2A is complete and accepted. The owner verified the inventory and pagination, compared both named groups across the analytics and wafer routes, and ran the independent arithmetic audit for each equipment filter. The steps below remain available for repeating those checks against current evidence. [Observed results](testing_report.md#phase-452a-live-api-acceptance)

Run this read-only procedure from the repository root using PowerShell 7.5 or later. Use the existing application database at `0003_quality_observations` and the owning account. Keep the workspace idle while comparing separate requests. This procedure uses the existing login and reads persisted evidence. No migration, submission or attachment is required. [Equipment endpoint contract](equipment_analytics.md)

### 1. Start the service and sign in

Run both blocks in [Start the backend and authenticate](#1-start-the-backend-and-authenticate). The first starts Uvicorn on loopback. The second checks database and model readiness, reads credentials with `Get-Credential`, retains the bearer token in the current session and resolves the account ID. Run the remaining blocks in that second terminal. Avoid printing the credential, login response or authorization headers.

```powershell
$anonymous = Invoke-WebRequest "$analyticsBase/api/v1/analytics/equipment" -SkipHttpErrorCheck
if ($anonymous.StatusCode -ne 401) { throw 'Expected authentication on the equipment route' }
$equipmentPage = Get-StratumEvidence 'analytics/equipment'
if ($equipmentPage.cohort.prediction_association -cne 'latest_persisted_prediction' -or
    $equipmentPage.cohort.output_scale -cne 'dataset_units') { throw 'Unexpected cohort metadata' }
```

### 2. Enumerate and reconcile the actual equipment inventory

```powershell
function Assert-EquipmentPage($page) {
    $i = $page.inventory
    $waferSum = 0L
    foreach ($group in $page.groups) { $waferSum += $group.wafer_count }
    if ($page.groups.Count -gt $page.filters.group_limit -or
        $page.groups.Count -ne $i.returned_group_count -or
        $waferSum -ne $i.returned_wafer_count -or
        $i.returned_group_count + $i.omitted_group_count -ne $i.total_group_count -or
        $i.returned_wafer_count + $i.omitted_wafer_count -ne $page.cohort.wafer_count) {
        throw 'Equipment page counts do not reconcile'
    }
}

$equipmentGroups = [Collections.Generic.List[object]]::new()
$page = $equipmentPage
$totalGroups = $page.inventory.total_group_count
while ($true) {
    Assert-EquipmentPage $page
    if ($page.inventory.total_group_count -ne $totalGroups -or
        $page.cohort.wafer_count -ne $equipmentPage.cohort.wafer_count) { throw 'Inventory changed during paging' }
    foreach ($group in $page.groups) { $equipmentGroups.Add($group) }
    if ($equipmentGroups.Count -eq $totalGroups) { break }
    if (!$page.groups.Count -or $equipmentGroups.Count -gt $totalGroups) { throw 'Unexpected page size' }
    $page = Get-StratumEvidence 'analytics/equipment' @{ group_offset = $equipmentGroups.Count }
}
$allWafers = 0L
$missingWafers = 0L
foreach ($group in $equipmentGroups) {
    $allWafers += $group.wafer_count
    if ($null -eq $group.equipment) { $missingWafers += $group.wafer_count }
}
if ($allWafers -ne $equipmentPage.cohort.wafer_count -or
    $missingWafers -ne $equipmentPage.inventory.missing_equipment_wafer_count) { throw 'Inventory totals differ' }
$equipmentPage.inventory
$equipmentGroups | Select-Object equipment, wafer_count, unavailable_runstart_count

$one = Get-StratumEvidence 'analytics/equipment' @{ group_limit = 1 }
Assert-EquipmentPage $one
if ($totalGroups -gt 0 -and ($one.groups.Count -ne 1 -or
    $one.groups[0].equipment -cne $equipmentGroups[0].equipment)) { throw 'Unexpected first group' }
$past = Get-StratumEvidence 'analytics/equipment' @{ group_limit = 1; group_offset = $totalGroups }
Assert-EquipmentPage $past
if ($past.groups.Count -ne 0 -or $past.inventory.omitted_group_count -ne $totalGroups) { throw 'Expected an empty page' }
$absent = 'verification-' + [guid]::NewGuid().ToString('N')
$empty = Get-StratumEvidence 'analytics/equipment' @{ equipment = $absent }
Assert-EquipmentPage $empty
if ($empty.cohort.wafer_count -ne 0 -or $empty.inventory.total_group_count -ne 0) { throw 'Expected an empty cohort' }
```

The last accepted workspace had 24 wafers and 24 selected version 1.0.0 predictions, two physical measurements, two pairs per target and two canonical quality receipts. All four labels had 2 good, 0 bad and 22 unavailable. Stability had 1 stable, 1 unstable and 22 unavailable. The snapshot had 21 upload and three manual wafers, four unavailable runstarts, 24 flagged and elevated-missingness wafers and 11 extreme-sensor warnings. Record the current outputs, including any differences, before comparing the historical references.

### 3. Compare named groups, existing detail routes and filters

```powershell
function Compare-EquipmentQuality([hashtable]$filter) {
    $evidence = Get-StratumEvidence 'analytics/equipment' $filter
    Assert-EquipmentPage $evidence
    $quality = Get-StratumEvidence 'analytics/quality' ($filter + @{ investigation_limit = 50 })
    $overview = Get-StratumEvidence 'analytics/overview' $filter
    if ($evidence.cohort.wafer_count -ne $quality.cohort.wafer_count -or
        $evidence.cohort.wafer_count -ne $overview.cohort.wafer_count) { throw 'Cohort counts differ across routes' }
    foreach ($key in $filter.Keys) {
        if ($evidence.filters.$key -cne $quality.filters.$key) { throw "Effective filter differs for $key" }
    }
    if (!$evidence.groups.Count) {
        foreach ($target in 'mean_thickness', 'mean_resistance') {
            if ($quality.paired.$target.paired_count -ne 0 -or $null -ne $quality.paired.$target.mae) {
                throw "Expected unavailable paired metrics for $target"
            }
        }
        return
    }
    if ($evidence.groups.Count -ne 1 -or $evidence.groups[0].equipment -cne $filter.equipment) {
        throw 'Expected one exact equipment identifier'
    }
    $group = $evidence.groups[0]
    foreach ($section in 'coverage', 'recorded_quality', 'recorded_stability', 'paired', 'warnings') {
        if (($group.$section | ConvertTo-Json -Depth 10 -Compress) -cne
            ($quality.$section | ConvertTo-Json -Depth 10 -Compress)) { throw "Equipment and quality differ for $section" }
    }
    if (($group.ingestion_sources | ConvertTo-Json -Compress) -cne
        ($overview.ingestion_sources | ConvertTo-Json -Compress)) { throw 'Ingestion counts differ' }
    if ($group.unavailable_runstart_count -ne $quality.trends.unavailable_timestamp_count) { throw 'Unavailable dates differ' }
    foreach ($label in $group.recorded_quality.PSObject.Properties.Value) {
        $known = $label.good_count + $label.bad_count
        if ($known + $label.unavailable_count -ne $group.wafer_count -or $label.known.count -ne $known -or
            $label.known.denominator -ne $group.wafer_count -or $label.good_among_known.denominator -ne $known -or
            $label.bad_among_known.denominator -ne $known) { throw 'Recorded quality denominators differ' }
    }
    $stability = $group.recorded_stability
    $known = $stability.stable_count + $stability.unstable_count
    if ($known + $stability.unavailable_count -ne $group.wafer_count -or $stability.known.count -ne $known -or
        $stability.known.denominator -ne $group.wafer_count -or $stability.stable_among_known.denominator -ne $known -or
        $stability.unstable_among_known.denominator -ne $known) { throw 'Recorded stability denominators differ' }
    $w = $group.warnings
    if ($w.available.count + $w.unavailable.count -ne $w.selected_prediction_count -or
        $w.any_warning.count + $w.no_warning.count -ne $w.available.count -or
        $w.available.denominator -ne $w.selected_prediction_count -or
        $w.unavailable.denominator -ne $w.selected_prediction_count) { throw 'Warning totals differ' }
    $warningRates = @($w.any_warning, $w.no_warning, $w.other_codes) + @($w.codes.PSObject.Properties.Value)
    foreach ($rate in $warningRates) {
        if ($rate.denominator -ne $w.available.count) { throw 'Unexpected warning denominator' }
    }
    foreach ($target in 'mean_thickness', 'mean_resistance') {
        $refs = $quality.investigation.$target
        if ($refs.eligible_count -ne $group.paired.$target.paired_count) { throw "Pair count differs for $target" }
        $item = $refs.items | Select-Object -First 1
        if (!$item) { continue }
        $wafer = Get-StratumEvidence "wafers/$($item.wafer_id)"
        $pair = $wafer.measurement_comparisons | Where-Object measurement_id -CEQ $item.measurement_id
        if ($wafer.equipment -cne $group.equipment -or $wafer.prediction_history[0].id -cne $item.prediction_id -or
            $pair.prediction_id -cne $item.prediction_id -or $pair.$target.predicted_value -ne $item.predicted_value -or
            $pair.$target.measured_value -ne $item.measured_value -or
            $pair.$target.signed_residual -ne -$item.signed_error) { throw "Wafer reference differs for $target" }
    }
    $group
}

$equipmentOne = Compare-EquipmentQuality @{ equipment = 'equipment_1' }
$equipmentFourteen = Compare-EquipmentQuality @{ equipment = 'equipment_14' }
$equipmentOne, $equipmentFourteen | ConvertTo-Json -Depth 10
Compare-EquipmentQuality @{ equipment = $absent }
```

Record each group's coverage, paired metrics, recorded distributions and warnings. Compare group counts against its exact filtered cohort. The previous `equipment_1` cohort had six wafers, six selected predictions, one physical measurement, one canonical observation and six flagged wafers, all from upload. Per-code counts may overlap. If either identifier is absent, record its empty result and repeat the named drill-down for a current identifier from the inventory.

```powershell
$knownReferences = @(
    @{ id = 'a2d3b4a7-627e-4ebc-b602-df39959f52be'; source = 'V612558718'; equipment = 'equipment_1'
       observation = '0b3a2826-ef88-4724-8efe-545eb575cbe7'; stability = 'unstable'
       tp = 150.79783630371094; tm = 150.17160998495598; rp = 0.0029088386800140142; rm = 0.0029236149535607 },
    @{ id = 'df6613e1-e507-42b3-9dd8-9215b2981f80'; source = 'V612515011'; equipment = 'equipment_14'
       observation = 'd1669add-3835-4720-aa04-d4faf1406f52'; stability = 'stable'
       tp = 152.00534057617188; tm = 152.20442179070992; rp = 0.00288702012039721; rm = 0.0028849873583395 }
)
$filterWafer = $null
foreach ($reference in $knownReferences) {
    $reply = Invoke-WebRequest "$analyticsBase/api/v1/wafers/$($reference.id)" -Headers $analyticsHeaders -SkipHttpErrorCheck
    if ($reply.StatusCode -eq 404) { Write-Warning "Reference $($reference.source) is absent"; continue }
    if ($reply.StatusCode -ne 200) { throw "Unexpected wafer detail status $($reply.StatusCode)" }
    $wafer = ConvertFrom-Json -InputObject $reply.Content -DateKind String
    $prediction = $wafer.prediction_history | Select-Object -First 1
    $measurement = $wafer.measurements | Select-Object -First 1
    $receipt = $wafer.quality_observation
    if ($wafer.source_wafer_id -cne $reference.source -or $wafer.equipment -cne $reference.equipment -or
        $receipt.id -cne $reference.observation -or $receipt.stable_state -cne $reference.stability -or
        $prediction.predictions.mean_thickness -ne $reference.tp -or $measurement.mean_thickness -ne $reference.tm -or
        $prediction.predictions.mean_resistance -ne $reference.rp -or $measurement.mean_resistance -ne $reference.rm -or
        @($receipt.quality_thickness, $receipt.quality_resistance, $receipt.quality_resistivity,
          $receipt.quality_overall | Where-Object { $_ -cne 'good' }).Count -ne 0) {
        Write-Warning "Current evidence differs from the historical reference for $($reference.source)"
    }
    if ($wafer.equipment -and $wafer.runstart -and $prediction.model_version) { $filterWafer = $wafer }
}

if ($filterWafer) {
    $key = $filterWafer.equipment
    $version = $filterWafer.prediction_history[0].model_version
    $from = $filterWafer.runstart
    $culture = [Globalization.CultureInfo]::InvariantCulture
    $before = [datetime]::Parse($from, $culture).AddDays(1).ToString('yyyy-MM-ddTHH:mm:ss.ffffff', $culture)
    Compare-EquipmentQuality @{ equipment = $key; model_version = $version }
    Compare-EquipmentQuality @{ equipment = $key; runstart_from = $from; runstart_before = $before }
    foreach ($source in 'manual', 'upload', 'replay') {
        Compare-EquipmentQuality @{ equipment = $key; ingestion_source = $source }
    }
}
```

If neither reference supplies all filter values, find a currently owned wafer with stored equipment, manufacturing runstart and a selected prediction in Wafer Explorer. Set `$filterWafer` using `Get-StratumEvidence 'wafers/<owned-wafer-uuid>'` and rerun the filter portion. The date result excludes unavailable timestamps. When using a drill-down reference, the registry can carry equipment and date bounds. The quality route carries all five cohort filters.

### 4. Independently verify the paired arithmetic

Reuse the existing [independent read-only calculation](#4-independently-calculate-errors-for-the-actual-owner-cohort) with the same authenticated session. In that block, replace `$analyticsAuditFilters = @{}` with `$analyticsAuditFilters = @{ equipment = 'equipment_1' }`. Repeat with `equipment_14`. Keep the final `Remove-Variable analyticsHeaders` for the last run only. This compares the independently selected full target pair sets to Quality Monitoring, and the checks above compare those same fields to Equipment Analytics. The audit is read-only and verifies the database identity and role before reading evidence. Pass current filters to the same block if independently checking a combined cohort.

If a target in either group still has exactly one pair and that pair is the reference wafer, use its independently retrieved values to confirm signed bias equals predicted minus measured, MAE and RMSE both equal the absolute difference, and MAPE percent equals 100 times the absolute difference divided by the measured value. The accepted thickness errors were +0.6262263187549593 for V612558718 and −0.19908121453804029 for V612515011. The corresponding resistance errors were −0.000014776273546685936 and +0.00000203276205771024. [Accepted arithmetic](testing_report.md#independent-equipment-arithmetic)

## Phase 4.5.1C browser verification

The owner completed genuine browser verification on December 8, 2026, including the then-open attachment slot for `V612515011`. Both historical receipts now exist in the accepted workspace. Use the read-only walkthrough to repeat the inspection and compare it with the recorded before-and-after evidence. [Browser acceptance](testing_report.md#phase-451c-live-browser-acceptance)

Use the application database already at revision `0003_quality_observations`, the trusted 1.0.0 bundle and the owning account. Use the existing local configuration, Node 24 and npm 11.

From the repository root in the first PowerShell terminal:

```powershell
.\.venv-app\Scripts\python.exe -m uvicorn backend.app.main:create_app --factory --host 127.0.0.1 --port 8000 --no-proxy-headers
```

From the repository root in a second terminal, check readiness and start Vite. For an existing frontend install, start directly with the last command after changing directory.

```powershell
Invoke-RestMethod 'http://127.0.0.1:8000/health/ready'
Set-Location frontend
npm.cmd ci
npm.cmd run dev -- --port 5173 --strictPort
```

1. Open `http://127.0.0.1:5173/app/quality` and sign in as the owner. Check that sign-in returns to Quality Monitoring. Open the browser Network panel and compare displayed figures with the current authenticated `analytics/quality` JSON response. Use `analytics/overview` for channel composition. Keep the workspace idle during comparisons across requests. The readiness badge reports the existing backend checks separately from persisted analytics.
2. Capture the dark desktop view with the filters and Overview and coverage. The prior unfiltered snapshot had 24 wafers, 24 selected predictions at 1.0.0, two physical records and two pairs per target, one quality receipt, one known stability record, 24 flagged wafers, and 21 upload and three manual wafers. Look for explicit counts and denominators. Use the browser zoom or separate screenshots for below-the-fold sections.
3. Capture Recorded manufacturing quality and the stability cross-tab. The prior snapshot had 1 good, 0 bad and 23 unavailable for each of the four labels. Stability had 0 stable, 1 unstable and 23 unavailable. Confirm the good and unstable cell contains one wafer. Capture Input diagnostics. The last snapshot had 24 elevated-missingness warnings and 11 extreme-sensor warnings. Check their denominators against the response and the overlap disclosure.
4. In Operational prediction performance, switch from thickness to resistance and enable **Show exact values**. Compare both targets with the live JSON and capture both views. The previous unfiltered reference is below. Check that MAPE is already percent and that signed bias and the investigation signed error use predicted minus measured. The wafer Measurements section uses measured minus predicted.

   | Target | Paired count | MAE | RMSE | MAPE percent | Signed bias |
   | --- | ---: | ---: | ---: | ---: | ---: |
   | Thickness | 2 | 0.4126537666464998 | 0.46464649588871815 | 0.2739028517122539 | 0.21357255210845952 |
   | Resistance | 2 | 8.404517802198088e-6 | 1.0546809505953848e-5 | 0.28793553314905057 | -6.371755744487848e-6 |

5. In Manufacturing-time trends, check that the earlier snapshot’s monthly rows show four dated wafers in July 2021 and 16 in August 2021, with four unavailable timestamps. Open **View manufacturing trend data**. Compare the paired chart values with the matched means and their paired counts, then compare the independently summarized predicted and measured populations in the table. Capture the trend chart and expanded table. Try day and week grouping and apply a trend limit of 1 to check older bucket and wafer omissions where available.
6. Apply `equipment_1`. The owner confirmed six wafers. Compare physical and quality coverage with the current response, and capture the filtered view and its URL. Reset, apply model version `1.0.0` and compare with the accepted 24 wafers. Reset again and apply `2021-08-08T09:53:01` as the inclusive start and `2021-08-09T09:53:01` as the exclusive end. The previous interval had two wafers and one pair per target. Apply an equipment identifier absent from the live workspace to check the empty cohort and unavailable metrics. Use browser Back, reload, **Reset filters**, and **Refresh evidence** to verify the applied cohort and the URL.
7. In Highest absolute errors, try an investigation limit of 1 and capture the reference, signed and absolute errors, version, warning and quality columns, and eligible and omitted counts. Open a reference and confirm the UUID in the resulting Wafer Explorer URL matches the reference. Open the **Quality Evidence** tab. For the known receipt, go directly to `http://127.0.0.1:5173/app/wafers/a2d3b4a7-627e-4ebc-b602-df39959f52be?section=quality` after sign-in. Confirm `V612558718`, four good labels, unstable stability, source provenance and the separate receipt timestamp. Expand **Quality receipt identifiers** and verify observation `0b3a2826-ef88-4724-8efe-545eb575cbe7`. Capture the receipt with the identifiers expanded.
8. Switch to light theme and repeat coverage, trends and the receipt at tablet and phone widths such as 820 and 390 pixels. Capture the light mobile filters and dark mobile trends or receipt. Use Tab and Enter to reach section links, the trend data disclosure and scrollable tables. Confirm the page itself fits the viewport.

The one-receipt figures above are pre-attachment references. The owner later verified two receipts and two known stability records, each covering 2/24 wafers. Reconcile repeat screenshots with the current API responses. [Before-and-after results](testing_report.md#phase-451c-live-browser-acceptance)

### Optional owner-executed attachment

The owner already performed this procedure for `V612515011`. Use the recorded receipt for future verification of that wafer. The procedure applies to a genuinely eligible historical wafer with an open slot if the owner explicitly chooses to create another immutable receipt after the read-only checks.

1. In the owning account, open the selected wafer in Wafer Explorer. Check the original AlCu historical identity in its overview and confirm that Quality Evidence shows an open slot. Stop the procedure if the receipt already exists or the identity differs.
2. In a terminal at the repository root, independently extract the evidence from the original fingerprint-checked local dataset. Replace the example identifier with the selected source wafer ID.

   ```powershell
   .\.venv-app\Scripts\python.exe -B -m scripts.extract_quality --wafer-id V612515011
   ```

3. Verify the output source ID and original source reference. Review all four labels and stability. In Quality Evidence explicitly select **Infineon AlCu historical observation** and enter each field exactly as extracted, preserving unavailable fields. The original dataset supplies no observation timestamp. Review the destination, fields and provenance under **Review quality attachment**. A partial attachment permanently closes the slot. Confirm only after the proposed evidence matches the verified original row.
4. Confirm once. If a reply is uncertain, use **Retry previous submission** for the same key and payload, or check the stored wafer record. On success, verify the refreshed receipt, its IDs and the independently preserved physical measurement section. Revisit Quality Monitoring or select **Refresh evidence** and reconcile the new coverage and counts with the live response. Record this optional write separately from the read-only checks.

## Phase 4.5.1B user verification

The owner completed this procedure using PowerShell 7.7.0 on December 8, 2026. Phase 4.5.1B is complete and accepted. The commands remain available for repeating the read-only checks against the workspace as it changes. [Live acceptance and observed results](testing_report.md#phase-451b-live-acceptance)

Use the existing migrated application workspace and the account that owns its historical wafer. Run these blocks from the repository root in PowerShell 7.5 or later. This procedure reads existing evidence. Sign-in uses the existing POST login, which issues a token without writing evidence. No migration, attachment or replay is needed. Keep the workspace idle during comparisons across separate requests. Each analytics request has its own consistent snapshot.

### 1. Start the backend and authenticate

In the first terminal:

```powershell
.\.venv-app\Scripts\python.exe -m uvicorn backend.app.main:create_app --factory --host 127.0.0.1 --port 8000 --no-proxy-headers
```

In a second terminal, use the same session for the remaining PowerShell blocks:

```powershell
$ErrorActionPreference = 'Stop'
$analyticsBase = 'http://127.0.0.1:8000'
$ready = Invoke-RestMethod "$analyticsBase/health/ready"
if ($ready.status -ne 'ready' -or !$ready.database -or !$ready.model) { throw 'Check backend readiness' }
$credential = Get-Credential -Message 'Enter the owning STRATUM email and password'
if (!$credential) { throw 'Login cancelled' }
$body = @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password }
$login = Invoke-RestMethod "$analyticsBase/api/v1/auth/login" -Method Post -ContentType 'application/json' -Body ($body | ConvertTo-Json)
$analyticsHeaders = @{ Authorization = "Bearer $($login.access_token)" }
Remove-Variable credential, body, login

function Get-StratumEvidence([string]$path, [hashtable]$filters = @{}) {
    $parts = foreach ($key in $filters.Keys) {
        '{0}={1}' -f [uri]::EscapeDataString($key), [uri]::EscapeDataString([string]$filters[$key])
    }
    $query = if ($parts) { '?' + ($parts -join '&') } else { '' }
    $response = Invoke-WebRequest "$analyticsBase/api/v1/$path$query" -Headers $analyticsHeaders
    ConvertFrom-Json -InputObject $response.Content -DateKind String
}

$analyticsOwner = (Get-StratumEvidence 'auth/me').id
```

### 2. Read the overview, detailed evidence and recorded denominators

```powershell
$overview = Get-StratumEvidence 'analytics/overview'
$quality = Get-StratumEvidence 'analytics/quality'
$overview | ConvertTo-Json -Depth 6
$quality.coverage | ConvertTo-Json -Depth 6
$quality.recorded_quality | ConvertTo-Json -Depth 6
$quality.recorded_stability | ConvertTo-Json -Depth 6
$quality.quality_stability | ConvertTo-Json -Depth 6
$quality.warnings | ConvertTo-Json -Depth 6
$quality.model_versions | ConvertTo-Json -Depth 6
$quality.trends | ConvertTo-Json -Depth 8
$quality.paired | ConvertTo-Json -Depth 6
```

Compare the two observed wafer counts and shared coverage fields. Selected and absent predictions sum to the cohort. Measurement attachments may outnumber eligible pairs. For each property and overall quality, good + bad + unavailable equals the cohort, while the denominator for good and bad shares is the corresponding known count. Check the same identities for stability. A wafer with good overall quality can have unstable recorded stability. In the warning summary, available + unavailable equals selected predictions, and flagged + clear equals available. Additive totals are valid for those two identities. Per-code counts can overlap. Check the reported time basis and actual bucket starts. Returned bucket wafer counts, omitted dated wafers and unavailable timestamps sum to the cohort. Check each bucket's paired count and both paired means separately from its unpaired means. Record the current values as observed, including any unavailable or empty groups.

### 3. Verify the previously observed wafers and filter with persisted values

```powershell
$first = Get-StratumEvidence 'wafers/a2d3b4a7-627e-4ebc-b602-df39959f52be'
$second = Get-StratumEvidence 'wafers/df6613e1-e507-42b3-9dd8-9215b2981f80'
$references = @(
    @{ detail = $first; source = 'V612558718'; tp = 150.79783630371094; tm = 150.17160998495598
       rp = 0.0029088386800140142; rm = 0.0029236149535607 },
    @{ detail = $second; source = 'V612515011'; tp = 152.00534057617188; tm = 152.20442179070992
       rp = 0.00288702012039721; rm = 0.0028849873583395 }
)
foreach ($reference in $references) {
    $wafer = $reference.detail
    $latest = $wafer.prediction_history | Select-Object -First 1
    $pair = $wafer.measurement_comparisons | Select-Object -First 1
    $measurement = $wafer.measurements | Select-Object -First 1
    if ($wafer.source_wafer_id -cne $reference.source -or !$latest -or !$pair -or !$measurement -or
        $pair.prediction_id -cne $latest.id -or $pair.measurement_id -cne $measurement.id -or
        $pair.model_version -cne $latest.model_version -or
        $latest.predictions.mean_thickness -ne $reference.tp -or $measurement.mean_thickness -ne $reference.tm -or
        $latest.predictions.mean_resistance -ne $reference.rp -or $measurement.mean_resistance -ne $reference.rm -or
        $pair.mean_thickness.predicted_value -ne $reference.tp -or $pair.mean_thickness.measured_value -ne $reference.tm -or
        $pair.mean_resistance.predicted_value -ne $reference.rp -or $pair.mean_resistance.measured_value -ne $reference.rm) {
        Write-Warning "Reference differs for $($reference.source). Use current evidence for arithmetic."
    }
}
$first.quality_observation
$second.quality_observation

$equipment = $first.equipment
$version = $first.prediction_history[0].model_version
$start = $first.runstart
if ($equipment) { Get-StratumEvidence 'analytics/overview' @{ equipment = $equipment } | ConvertTo-Json -Depth 6 }
if ($version) { Get-StratumEvidence 'analytics/quality' @{ model_version = $version; investigation_limit = 0 } | ConvertTo-Json -Depth 8 }
if ($start) {
    $parsed = [datetime]::Parse($start, [Globalization.CultureInfo]::InvariantCulture)
    $before = $parsed.AddDays(1).ToString('yyyy-MM-ddTHH:mm:ss.ffffff', [Globalization.CultureInfo]::InvariantCulture)
    Get-StratumEvidence 'analytics/quality' @{
        runstart_from = $start; runstart_before = $before; trend_interval = 'day'; trend_limit = 4
    } | ConvertTo-Json -Depth 8
}

$absentEquipment = 'verification-' + [guid]::NewGuid().ToString('N')
$empty = Get-StratumEvidence 'analytics/quality' @{ equipment = $absentEquipment }
if ($empty.cohort.wafer_count -ne 0 -or $empty.coverage.selected_prediction.proportion -ne $null -or
    $empty.paired.mean_thickness.mae -ne $null -or $empty.trends.buckets.Count -ne 0) { throw 'Unexpected empty cohort' }
```

If a reference returns 404, use a currently owned wafer from Wafer Explorer. If the first detail lacks equipment, model version or runstart, use a persisted value from another owned wafer. Confirm the equipment and version matches, and check that the inclusive manufacturing date starts with the returned timestamp and that records on or after the exclusive bound are absent. A trend bucket starts at its calendar boundary, even when the filter starts later that day. For V612558718, check the existing quality observation ID `0b3a2826-ef88-4724-8efe-545eb575cbe7`, its four good labels, and unstable state, if still visible. V612515011 previously had no quality attachment. If its current state differs, use the actual response as evidence.

Compare a bounded high-error reference to its current wafer detail:

```powershell
foreach ($target in 'mean_thickness', 'mean_resistance') {
    $item = $quality.investigation.$target.items | Select-Object -First 1
    if (!$item) { continue }
    $detail = Get-StratumEvidence "wafers/$($item.wafer_id)"
    $pair = $detail.measurement_comparisons | Where-Object measurement_id -CEQ $item.measurement_id
    if ($detail.prediction_history[0].id -cne $item.prediction_id -or $pair.prediction_id -cne $item.prediction_id -or
        $pair.$target.predicted_value -ne $item.predicted_value -or $pair.$target.measured_value -ne $item.measured_value -or
        $pair.$target.signed_residual -ne -$item.signed_error) { throw "Investigate changed or mismatched evidence for $target" }
}
```

### 4. Independently calculate errors for the actual owner cohort

Run the following block on the machine hosting the existing local application. It uses the nonprivileged application database connection from local configuration, sets the owner from the authenticated `/auth/me` response and reads one repeatable-read, read-only snapshot. It selects the latest prediction from the ordered history with PostgreSQL `DISTINCT ON`, then computes metrics independently in Python from the raw values. The block prints only paired counts and error metrics. It checks the entire unfiltered cohort. For a smaller filtered comparison, set `$analyticsAuditFilters` below and use the same filters for the HTTP request and the read-only calculation.

```powershell
$analyticsAuditFilters = @{}
# Example using a previously verified persisted filter:
# $analyticsAuditFilters = @{ model_version = $version }
$verifyQuality = Get-StratumEvidence 'analytics/quality' ($analyticsAuditFilters + @{ investigation_limit = 0 })
$auditFilterJson = $analyticsAuditFilters | ConvertTo-Json -Compress
# Transfer only the owner UUID and filters as arguments. Python reads the database configuration locally.
$auditFilterArg = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($auditFilterJson))
$auditJson = @'
import base64
import json
import math
import sys
from datetime import datetime
from decimal import Decimal, localcontext
from uuid import UUID

from sqlalchemy import text
from backend.app.config import PRODUCTION_ENV, database_settings, environment
from backend.app.db import make_engine

owner = UUID(sys.argv[1])
filters = json.loads(base64.b64decode(sys.argv[2]))
assert filters.keys() <= {"equipment", "model_version", "runstart_from", "runstart_before", "ingestion_source"}
settings = database_settings(environment(PRODUCTION_ENV))
u = settings.url
assert (u.host, u.port, u.database, u.username, bool(u.query)) == ("127.0.0.1", 5432, "stratum", "stratum_app", False)
conditions = ["w.owner_id = :owner"]
params = {"owner": owner}
for name, column in (("equipment", "w.equipment"), ("ingestion_source", "j.source_type")):
    if name in filters:
        conditions.append(f"{column} = :{name}")
        params[name] = filters[name]
for name, operator in (("runstart_from", ">="), ("runstart_before", "<")):
    if name in filters:
        conditions.append(f"w.runstart {operator} :{name}")
        params[name] = datetime.fromisoformat(filters[name])
if "runstart_from" in filters or "runstart_before" in filters:
    conditions.append("w.runstart BETWEEN :minimum AND :maximum")
    params.update(minimum=datetime.min, maximum=datetime.max)
query = f"""
    WITH owned AS (
        SELECT w.id, w.owner_id FROM wafers w
        JOIN ingestion_jobs j ON j.id = w.job_id AND j.owner_id = w.owner_id
        WHERE {' AND '.join(conditions)}
    ),
    latest AS (
        SELECT DISTINCT ON (p.wafer_id)
            p.wafer_id, p.owner_id, p.model_version, p.mean_thickness, p.mean_resistance
        FROM predictions p
        JOIN owned w ON p.wafer_id = w.id AND p.owner_id = w.owner_id
        WHERE p.owner_id = :owner
        ORDER BY p.wafer_id, p.created_at DESC, p.id DESC
    )
    SELECT p.mean_thickness, m.mean_thickness, p.mean_resistance, m.mean_resistance
    FROM latest p
    JOIN measurements m ON m.wafer_id = p.wafer_id AND m.owner_id = p.owner_id
    WHERE m.owner_id = :owner
"""
if "model_version" in filters:
    query += " AND p.model_version = :model_version"
    params["model_version"] = filters["model_version"]

def as_json(value):
    number = float(value)
    return number if math.isfinite(number) and (number != 0 or value == 0) else None

engine = make_engine(settings)
targets = ("mean_thickness", "mean_resistance")
with engine.connect() as conn, localcontext() as ctx:
    ctx.prec = 1600
    conn.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
    assert conn.execute(text("""
        SELECT current_database(), session_user, current_user, rolsuper, rolbypassrls
        FROM pg_roles WHERE rolname = current_user
    """)).one() == ("stratum", "stratum_app", "stratum_app", False, False)
    assert conn.scalar(text("SELECT active FROM users WHERE id = :owner"), {"owner": owner}) is True
    conn.execute(text("SELECT set_config('stratum.owner_id', CAST(:owner AS text), true)"), {"owner": owner})
    totals = {name: [0, Decimal(0), Decimal(0), Decimal(0), Decimal(0)] for name in targets}
    with conn.execute(text(query).execution_options(stream_results=True), params) as records:
        for predicted_t, measured_t, predicted_r, measured_r in records:
            for name, p, m in zip(targets, (predicted_t, predicted_r), (measured_t, measured_r)):
                if not all(v is not None and math.isfinite(v) and v > 0 for v in (p, m)):
                    continue
                error = Decimal.from_float(p - m)
                sums = totals[name]
                sums[0] += 1
                sums[1] += abs(error)
                sums[2] += error * error
                sums[3] += 100 * abs(error) / Decimal.from_float(m)
                sums[4] += error
    output = {}
    for name, (count, absolute, squared, percentage, signed) in totals.items():
        values = (absolute / count, (squared / count).sqrt(), percentage / count, signed / count) if count else (None,) * 4
        output[name] = {"paired_count": count, "mape_count": count, "mape_excluded_count": 0}
        output[name].update((metric, as_json(value) if value is not None else None) for metric, value in
                            zip(("mae", "rmse", "mape_percent", "bias"), values))
    print(json.dumps(output, allow_nan=False))
engine.dispose()
'@ | & .\.venv-app\Scripts\python.exe - $analyticsOwner $auditFilterArg
if ($LASTEXITCODE -ne 0) { throw 'Independent read-only calculation failed' }
$audit = $auditJson | ConvertFrom-Json
foreach ($target in 'mean_thickness', 'mean_resistance') {
    $expected = $audit.$target
    $reported = $verifyQuality.paired.$target
    foreach ($name in 'paired_count', 'mape_count', 'mape_excluded_count') {
        if ($expected.$name -ne $reported.$name) { throw "Denominator differs for $target/$name" }
    }
    foreach ($name in 'mae', 'rmse', 'mape_percent', 'bias') {
        if (($null -eq $expected.$name) -or ($null -eq $reported.$name)) {
            if ($expected.$name -ne $reported.$name) { throw "Availability differs for $target/$name" }
            continue
        }
        $tolerance = [Math]::Abs($expected.$name) * 1e-12
        if ($name -eq 'bias') { $tolerance = [Math]::Max($tolerance, [double]$expected.mae * 1e-15) }
        if ([Math]::Abs($expected.$name - $reported.$name) -gt $tolerance) { throw "Metric differs for $target/$name" }
    }
}
$audit
Remove-Variable analyticsHeaders
```

If the two historical references are unchanged and the selected eligible set for each target consists of precisely those two wafers, their reference arithmetic is:

| Target | Errors in wafer order above | MAE | RMSE | MAPE (%) | Bias |
| --- | --- | ---: | ---: | ---: | ---: |
| Mean thickness | +0.6262263187549593, −0.19908121453804029 | 0.4126537666464998 | 0.46464649588871815 | 0.2739028517122539 | +0.2135725521084595 |
| Mean resistance | −0.000014776273546685936, +0.00000203276205771024 | 0.000008404517802198088 | 0.000010546809505953848 | 0.2879355331490505 | −0.000006371755744487848 |

These values describe just the two previously observed pairs. The independent calculation above verifies the full selected set even when the two references cannot be isolated through supported filters. Record the actual readiness and HTTP outcomes, cohort and pair counts, verification results for the selected filters, and the independent arithmetic outcome for the phase gate.


## Phase 4.5.1A user verification

The user completed this procedure on December 8, 2026. The accepted application database reached revision `0003_quality_observations`. The steps below document the initial upgrade and first attachment. To review the accepted wafer, use authenticated GET requests for its existing observation and job. [Live acceptance](testing_report.md#phase-451a-live-acceptance)

Run these steps from the repository root in PowerShell 7 after accepting the code for live verification. Use the existing local PostgreSQL instance and the account that owns the historical wafer. Stop the backend while backing up and migrating. Keep the dump outside the repository and restrict access to it. The commands assume matching PostgreSQL client tools are on PATH.

### 1. Back up the application database

Use a database backup role that can read every owner's rows under forced RLS, for example the local PostgreSQL administrator. Supply its password at the PostgreSQL prompt. This is distinct from the STRATUM web login. A successful custom archive includes the schema, users and all owners' data. The following also reads the entire archive back through `pg_restore` without connecting it to a database.

```powershell
$ErrorActionPreference = 'Stop'
$backupRole = Read-Host 'PostgreSQL backup role'
$backupDir = Join-Path $env:LOCALAPPDATA 'STRATUM\backups'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$archive = Join-Path $backupDir ("stratum-before-451a-{0}.dump" -f [guid]::NewGuid())
pg_dump -h 127.0.0.1 -p 5432 -U $backupRole -W -d stratum -Fc -f $archive
if ($LASTEXITCODE -ne 0) { throw 'Backup failed. Stop before migration.' }
pg_restore --list $archive | Select-String 'TABLE DATA'
if ($LASTEXITCODE -ne 0) { throw 'Backup inventory failed' }
pg_restore --file=NUL $archive
if ($LASTEXITCODE -ne 0) { throw 'Backup archive read failed' }
Get-FileHash -Algorithm SHA256 $archive
```

Keep the archive path and digest. The application downgrade guard rejects normal-database downgrades. For recovery, restore the backup into a separate recovery database, verify its contents and coordinate any cutover. Restoring the pre-migration backup also returns data to the backup time.

### 2. Apply the migration and check readiness

Confirm the configured application connection matches the database just backed up. This command uses the same configuration resolution as Alembic, without displaying credentials.

```powershell
$py = '.\.venv-app\Scripts\python.exe'
& $py -c "from backend.app.config import PRODUCTION_ENV,environment,database_settings; u=database_settings(environment(PRODUCTION_ENV)).url; assert (u.host,u.port,u.database,u.username,dict(u.query))==('127.0.0.1',5432,'stratum','stratum_app',{}), 'Unexpected application connection'; print('Verified configured local application target')"
if ($LASTEXITCODE -ne 0) { throw 'Check the application configuration' }
& $py -m alembic -c backend/alembic.ini current
if ($LASTEXITCODE -ne 0) { throw 'Could not read application revision' }
```

For the first upgrade, confirm the displayed revision is `0002_batch_metadata`. Apply the specific new revision, confirm the resulting revision, then start the backend.

```powershell
& $py -m alembic -c backend/alembic.ini upgrade 0003_quality_observations
if ($LASTEXITCODE -ne 0) { throw 'Migration failed' }
& $py -m alembic -c backend/alembic.ini current
if ($LASTEXITCODE -ne 0) { throw 'Revision check failed' }
& $py -m uvicorn backend.app.main:create_app --factory --host 127.0.0.1 --port 8000 --no-proxy-headers
```

In a second PowerShell 7 terminal at the repository root, run the remaining blocks in order in the same session.

```powershell
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:8000'
$ready = Invoke-RestMethod "$base/health/ready"
if ($ready.status -ne 'ready' -or !$ready.database -or !$ready.model) { throw 'Readiness failed' }
```

### 3. Select the owned historical wafer and inspect its genuine request

This procedure uses the previously verified application UUID for `V612558718`. It verifies the response against that source ID, namespace and the existing physical observation before preparing a write. A 404 means this login cannot see that record. If verifying a different database, select the genuine historical wafer in the authenticated Wafer Explorer and use that wafer's actual UUID and source ID together. `V612515011` was previously verified under UUID `df6613e1-e507-42b3-9dd8-9215b2981f80`.

```powershell
$waferId = 'a2d3b4a7-627e-4ebc-b602-df39959f52be'
$sourceId = 'V612558718'
$waferUrl = "$base/api/v1/wafers/$waferId"
$credential = Get-Credential -Message 'Enter the owning STRATUM email and password'
if (!$credential) { throw 'Login cancelled' }
$loginBody = @{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password }
$login = Invoke-RestMethod "$base/api/v1/auth/login" -Method Post -ContentType 'application/json' -Body ($loginBody | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.access_token)" }
Remove-Variable loginBody, login, credential
$before = Invoke-RestMethod $waferUrl -Headers $headers
$expectedKey = 'source:["infineon-alcu","' + $sourceId + '"]'
if ($before.id -cne $waferId -or $before.source_wafer_id -cne $sourceId -or
    $before.source_record_key -cne $expectedKey -or $before.measurements.Count -ne 1 -or
    !$before.prediction_history.Count -or $before.PSObject.Properties.Name -cnotcontains 'quality_observation') {
    throw 'Unexpected wafer, source, physical measurement, prediction or schema'
}
if ($null -ne $before.quality_observation) { throw 'Quality already exists. Inspect the existing receipt.' }

$body = (& .\.venv-app\Scripts\python.exe -m scripts.extract_quality --wafer-id $sourceId) -join [Environment]::NewLine
if ($LASTEXITCODE -ne 0) { throw 'Original dataset extraction failed' }
$source = $body | ConvertFrom-Json
if ($source.provenance.source_wafer_id -cne $sourceId -or
    $source.provenance.source_type -cne 'infineon_alcu' -or
    $source.provenance.source_reference -cne 'apc_spc_AlCu_inputs_outputs.csv' -or
    $null -ne $source.provenance.measured_at) { throw 'Unexpected source provenance' }
$body
```

Inspect all five extracted fields and the provenance before proceeding. A read-only check for either wafer can also be run independently with `.\.venv-app\Scripts\python.exe -m scripts.extract_quality --wafer-id V612515011` or with `V612558718`.

### 4. Explicitly submit, retrieve and compare

Run the next block only to create the immutable observation. The first POST creates the job and record. If the network reply is lost, retry the same `$request` with the same key and body. A successful retry returns 200. Keep the original key for any later replay.

```powershell
$request = @{
    Uri = "$waferUrl/quality-observation"
    Method = 'Post'
    Headers = $headers + @{ 'Idempotency-Key' = "phase-451a-$sourceId-v1" }
    ContentType = 'application/json'
    Body = $body
}
$created = Invoke-WebRequest @request
if ($created.StatusCode -ne 201) { throw 'Expected first creation to return 201' }
$saved = $created.Content | ConvertFrom-Json
function JsonValue($value) { ConvertTo-Json -InputObject $value -Depth 50 -Compress }
if ($saved.wafer_id -cne $waferId -or !$saved.id -or !$saved.job_id -or !$saved.received_at) {
    throw 'Missing receipt identity or receipt time'
}
foreach ($field in $source.PSObject.Properties.Name) {
    if ((JsonValue $source.$field) -cne (JsonValue $saved.$field)) { throw "Receipt differs at $field" }
}
$after = Invoke-RestMethod $waferUrl -Headers $headers
if ((JsonValue $after.quality_observation) -cne (JsonValue $saved)) { throw 'Stored receipt differs' }
foreach ($field in $before.PSObject.Properties.Name) {
    if ($field -ne 'quality_observation' -and (JsonValue $before.$field) -cne (JsonValue $after.$field)) {
        throw "Prior wafer evidence changed at $field"
    }
}
$retry = Invoke-WebRequest @request
if ($retry.StatusCode -ne 200 -or $retry.Content -cne $created.Content) { throw 'Keyed retry differed' }
$job = Invoke-RestMethod "$base/api/v1/jobs/$($saved.job_id)" -Headers $headers
if ($job.source_type -ne 'quality' -or $job.status -ne 'succeeded' -or
    $job.record_count -ne 1 -or $job.succeeded_count -ne 1) { throw 'Unexpected quality job' }
"Verified wafer $waferId, observation $($saved.id), job $($saved.job_id), creation 201, replay 200."
Remove-Variable headers, request
```

Record the UUIDs, HTTP statuses, comparison outcome and readiness result for acceptance. The procedure performs one application evidence write plus its keyed replay. A second new-key submission is unnecessary. The migration round trip and schema drift verification belong exclusively to the isolated test database.

## Phase 4.4.1 local frontend

Use Node.js 24.x and npm 11.x and start the existing backend with its trusted
bundle and migrated PostgreSQL schema. Run `npm.cmd ci` and
`npm.cmd run dev -- --port 5173 --strictPort` from `frontend/`. The Vite proxy
forwards `/api/v1/` and `/health/` to `http://127.0.0.1:8000`. The backend
keeps its existing CORS policy. [Local setup](../frontend/README.md)

`npm.cmd run build` creates a static SPA in `frontend/dist/`. A production
host should serve that directory with HTTPS, forward the API and health
prefixes to FastAPI, and use `index.html` as the fallback for SPA routes.
For separate origins, configure the public `VITE_API_BASE_URL` at build time
and allow the exact frontend origin in backend CORS. Keep database credentials,
JWT secrets and the trusted bundle on the backend. Production hosting remains
proposed.

## Proposed deployment
Local first. Preserve exact model runtime from metadata.json (Python 3.14.3 and recorded library pins). Verify actual platform wheels and dependency compatibility before choosing image. Do not disable registry checks; if Linux incompatibility blocks container, use verified Windows local backend and PostgreSQL container, document limitation. Keep application-only dependencies separate where practical; pin after resolution. Do not copy raw dataset or secrets into image. Mount trusted bundle read-only, explicitly set model path/version. PostgreSQL persistent volume; run Alembic migration as explicit step before app startup. Backend readiness depends on DB and model; frontend build and explicit API origin. Configure environment: DATABASE_URL, JWT_SECRET, token TTL, CORS_ORIGINS, MODEL_BUNDLE_PATH, upload limits, optional LLM provider/model/key, approved replay source path. `.env.example` placeholders only. Keep actual `.env` ignored.

Proposed local commands after implementation: `docker compose config`, `docker compose up --build`, migration command as documented by actual implementation, health checks, browser demo, pytest and frontend build. Do not claim these commands work until executed. For cloud, only after local gate: verify hosting runtime, persistent managed PostgreSQL, HTTPS, environment secrets, trusted artifact transfer and health checks. No public raw-data endpoints. Record deployed URL only if actually reachable. Model generation remains via Notebook 17 until verified CLI reproduces metrics and population fingerprints; CLI stages a new unreleased bundle, never overwrites v1.0.0. See existing docs/model_artifact_build.md.
