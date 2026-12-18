# Android release signing

Same pattern as `anubisland/english-coach` (`docs/RELEASE_SETUP.md` there).

## Upload key

The upload keystore (RSA 4096, 30-year validity) lives outside the repo in
`~/.config/monthly-budget-manager/` (dir `700`, files `600`): `release.keystore`
and `keystore.properties`. **Back both up to the password manager** — under Play
App Signing a lost upload key can be reset through Play support, but it is slow.

Its certificate SHA-256 is pinned in `mobile/upload-cert.sha256` (public, not a
secret). The release job fails unless the AAB is signed with exactly that cert.

## Secrets

Set from the files, without a value ever appearing on a command line:

```bash
cd ~/.config/monthly-budget-manager
R=anubisland/Monthly-Budget-Manager
base64 -i release.keystore | tr -d '\n' | gh secret set ANDROID_KEYSTORE_BASE64 --repo $R
sed -n 's/^storePassword=//p' keystore.properties | tr -d '\n' | gh secret set ANDROID_KEYSTORE_PASSWORD --repo $R
sed -n 's/^keyPassword=//p'   keystore.properties | tr -d '\n' | gh secret set ANDROID_KEY_PASSWORD --repo $R
sed -n 's/^keyAlias=//p'      keystore.properties | tr -d '\n' | gh secret set ANDROID_KEY_ALIAS --repo $R
```

## How the AAB is signed

Briefcase has no Android signing option (no `-i` identity for Android, up to
0.4.8): `briefcase package android` writes an unsigned AAB to `mobile/dist/`.
`release.yml` then signs it with `jarsigner` and the upload key, as Briefcase's
own publishing docs describe, and compares the signer cert with the pin.

Actions → **build-and-release** → `build_only: true` builds only the signed AAB
(`android-release-aab` artifact) on Linux, with no desktop builds and no GitHub
release. Tag pushes and scheduled runs also attach the AAB to the release.

## Google Play (needs a Play Console account, manual)

Not wired yet. Create the app for `org.elwazir.budget_manager_mobile` in Play
Console, upload the first `android-release-aab` by hand under Internal testing,
and accept Play App Signing. Automating later uploads needs a
`PLAY_SERVICE_ACCOUNT_JSON` secret and an upload step like english-coach's
`deploy-play.yml`.
