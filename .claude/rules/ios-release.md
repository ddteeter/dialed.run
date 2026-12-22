---
paths:
  - "ios/scripts/release*"
  - "ios/**/ExportOptions*.plist"
  - "ios/**/*.entitlements"
  - "ios/**/Info.plist"
  - "ios/**/PrivacyInfo.xcprivacy"
  - "ios/project.yml"
  - "ios/Config/**"
---

# Signing, entitlements and versions

Loaded when you touch the project's spec, its configuration or a release
file.

- **Stop and ask the owner** before you change signing, an entitlement, a
  capability, a background mode, a purpose string, the bundle id or an App
  Group or Keychain group. Say what it does for the runner, and whether it
  needs the paid Apple account.
- `App/Info.plist` and `App/Entitlements/Base.entitlements` are written from
  `project.yml` on every generate. Change the key there.
- A purpose string describes a feature that exists in the build. The privacy
  manifest changes in the same PR as the code that needs it.
- Test-only keys stay out of Release: `Config/Debug-Info.plist` is merged
  into Debug builds only, and `ios/scripts/check-release` checks a built
  app.
- `MARKETING_VERSION` is edited in `project.yml`, in a release PR. The build
  number is set when the archive is made; never commit one.
- Uploading a build is the owner's.

## Never committed

Signing and App Store Connect credentials, a team id, provisioning profiles,
the Sentry DSN, testers and device ids
(`.claude/rules/publishing.md`). `Config/Secrets.xcconfig` is gitignored:
add a new setting to `Secrets.xcconfig.example`, with no value.
