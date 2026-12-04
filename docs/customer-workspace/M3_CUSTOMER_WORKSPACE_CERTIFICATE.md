# M3 FDE CUSTOMER WORKSPACE CERTIFICATE

## Status

**M3 FDE CUSTOMER WORKSPACE: BLOCKED — LIVE PRODUCTION ACCEPTANCE OUTSTANDING**

The M3 implementation and independent-verification hardening are merged. Repository CI and production deployment evidence are available, but this certificate remains BLOCKED until the live customer/FDE production acceptance tests below have current, retained evidence. A successful source-level test or deployment is not a substitute for customer acceptance.

## Implementation

- Original M3 workspace implementation: PR #58, merged.
- Evidence storage-host validation: PR #146, merged.
- Super-admin-only cross-tenant boundary: PR #147, merged.
- Evidence download integrity verification: PR #148, merged.
- Independent remediation verification enforcement: PR #149, merged as `05ee428eb3f47bada07fd24baeea338011e46018` on 2026-11-14.
- Current audited main commit: `f4a130d4d44363783cd866a664a12142afcb4334` (2026-12-04).
- Customer routes: implemented.
- Workspace API routes: implemented.
- Project lifecycle: implemented.
- Assessment lifecycle: implemented.
- Findings lifecycle: implemented.
- Evidence metadata/hash/private-storage boundary: implemented.
- Report lifecycle/versioning: implemented.
- Remediation lifecycle: implemented.
- Verification workflow: implemented and merged, including independent-verifier enforcement.
- Evidence requests: implemented.
- Canonical audit integration: implemented.

## Security

- Better Auth remains authoritative: source implementation verified; production login acceptance pending.
- Server-side authorization: implemented.
- Organization/project isolation: implemented and covered by tenant-boundary regression tests.
- Cross-tenant access: restricted to the explicit super-admin role; ordinary admin cross-tenant access is denied.
- Internal/customer visibility separation: implemented.
- Evidence download authorization: implemented.
- Evidence content hash and size verification on download: merged in PR #148.
- Upload validation/quota controls: implemented.
- Published report immutability: implemented.
- AI high-impact action boundary: documented and enforced by the permission model.
- Generic finding/remediation transitions cannot directly set `VERIFIED`: merged in PR #149.
- Dedicated verification requires a ready remediation, a pending finding, a verifier distinct from the remediation owner, and an atomic verification/audit transaction: merged in PR #149.

## FDE integration

- Browser bypass: prohibited.
- Tinlance → FDE API: implemented.
- Tenant propagation: implemented.
- Domain allowlist: implemented.
- Request correlation: implemented.
- Idempotency key: implemented.
- FDE API → `fde-mastery` triage path: verified in source and cross-repository CI; live deployed execution remains pending.

## CI and deployment evidence

### Current main commit

- Latest main branch commit: `bee3103fd19b909e470e8149a98ad947684e3661` (2026-12-04), which contains the merged SBOM action pin update.
- Previous production-ready code commit: `f4a130d4d44363783cd866a664a12142afcb4334`.
- GitHub Actions evidence for `f4a130d`: workflow run `47312113088` completed with all 10 CI jobs successful; the exact commit also has successful M6–M10, FDSE integration, enterprise validation, Phase VI, supply-chain, secret-scan and production-smoke workflows.
- Vercel deployment for `f4a130d`: `READY`; the production deployment URL and canonical aliases remain attached to that release.
- Vercel has rejected the newer `bee3103` deployment with a 24-hour deployment rate-limit response. No deployment for `bee3103` is available yet; production therefore remains on the last READY deployment at `f4a130d`.
- Production canonical-host and Gate E smoke checks passed for the deployed `f4a130d` release.

### PR #149 — merged

- PR: https://github.com/LloydCoder/Tinlance/pull/149
- Merge commit: `05ee428eb3f47bada07fd24baeea338011e46018`.
- Purpose: enforce independent remediation verification and close the generic VERIFIED-transition bypass.
- The PR is closed and merged; its historical preview-provisioning issue is no longer an open merge blocker.

## Production acceptance

The following must be exercised against the deployed environment with an authorized customer/test identity and retained evidence:

- Customer login and organization membership.
- Project creation and lifecycle.
- Assessment creation and live FDE execution through the Tinlance API into `fde-mastery`.
- Evidence upload and authenticated download, including hash/size integrity.
- Internal-versus-customer finding disclosure.
- Report publication and authenticated download.
- Customer attestation versus independent remediation verification.
- Cross-tenant denial for ordinary admins and members.
- Audit trail completeness and request correlation.

These are still pending production acceptance. CI, source tests and a READY deployment do not by themselves prove these workflows.

## Known limitations

- Current evidence upload is bounded to 4 MiB per file.
- Malware scanning is not claimed unless separately configured.
- Canonical report output is authenticated HTML; PDF generation is not claimed.
- Live FDE execution must be observed in deployment.

**Certification remains BLOCKED until every production acceptance test above has current evidence and an authorized customer/technical owner accepts the result. Repository CI and deployment success do not satisfy this gate.**
