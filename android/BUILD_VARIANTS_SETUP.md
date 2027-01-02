# Android Build Variants Setup (Dev vs Prod)

This document explains how to use the dev and prod build variants for the SMS Gateway Android app.

## Overview

The app now supports two build variants:
- **Dev**: For development and testing
- **Prod**: For production releases

## Key Differences

| Feature | Dev | Prod |
|---------|-----|------|
| Package Name | `com.vernu.sms.dev` | `com.vernu.sms` |
| App Name | "textbee.dev (Dev)" | "textbee.dev" |
| API Base URL | `https://api.dev.textbee.dev/api/v1/` | `https://api.textbee.dev/api/v1/` |
| Firebase Config | `app/src/dev/google-services.json` | `app/src/prod/google-services.json` |
| Version Suffix | `-dev` appended | No suffix |

## Setup Instructions

### 1. Firebase Configuration

#### For Production:
- The current `google-services.json` has been moved to `app/src/prod/google-services.json`
- No changes needed if you're already using the production Firebase project

#### For Development:
- Create a new Firebase project for development
- Download the `google-services.json` for your dev project
- **Important**: Make sure the package name in Firebase is set to `com.vernu.sms.dev`
- Replace the template file at `app/src/dev/google-services.json` with your actual dev configuration

### 2. API Configuration

The API base URLs are now configured via build variants:
- **Dev**: `https://api.dev.textbee.dev/api/v1/`
- **Prod**: `https://api.textbee.dev/api/v1/`

To change the dev API URL, edit the `buildConfigField` in `app/build.gradle`:
```gradle
dev {
    buildConfigField "String", "API_BASE_URL", '"https://api.dev.textbee.dev/api/v1/"'
}
```

## Channels

A second flavor dimension, `channel`, sets what the build includes. Variant names combine both, for example `prodDirectRelease` or `devStoreDebug`.

| Channel | What it includes |
|---------|------------------|
| `direct` (default) | Update check, website links, sticky notification service, QR scanner |
| `store` | None of these. Settings has an email support link. Limit errors show fixed texts. Adds the Google Play rating card and a Rate textbee row in Settings, both only for the package `app.textbee` installed by Google Play. |
| `foss` | Website links, sticky notification service, QR scanner. No Google or Firebase code, no crash reports, no update check. |

The `foss` channel exists only when you pass `-PtextbeeFoss`. See [Build the foss channel](#build-the-foss-channel).

Code that differs per channel lives in `app/src/direct/`, `app/src/store/` and `app/src/foss/`. Each file has the same API in every channel, so `app/src/main/` compiles with each of them.

Some code is shared by channels. `app/build.gradle` adds these folders to the channels that need them:

| Folder | What it holds | Channels |
|--------|---------------|----------|
| `app/src/google/` | Push messages, crash reports, screen views. The only code that uses Google libraries. | `direct`, `store` |
| `app/src/alwaysOn/` | Sticky notification service, checks for new messages, QR scanner | `direct`, `foss` |

Tests for one channel live in `app/src/testDirect/`, `app/src/testStore/` and `app/src/testFoss/`. Tests for `alwaysOn` live in `app/src/testAlwaysOn/`.

## Building the App

### Using Android Studio:
1. Open the "Build Variants" panel (View → Tool Windows → Build Variants)
2. Select the desired variant. Each name is environment, then channel, then build type:
   - `devDirectDebug` or `devStoreDebug`: development build for debugging
   - `devDirectRelease` or `devStoreRelease`: development release build
   - `prodDirectDebug` or `prodStoreDebug`: production build for debugging
   - `prodDirectRelease` or `prodStoreRelease`: production release build

### Using Command Line:
```bash
# Build dev debug
./gradlew assembleDevDirectDebug assembleDevStoreDebug

# Build dev release
./gradlew assembleDevDirectRelease assembleDevStoreRelease

# Build prod debug
./gradlew assembleProdDirectDebug assembleProdStoreDebug

# Build prod release (APKs, and an app bundle of the store channel)
./gradlew assembleProdDirectRelease assembleProdStoreRelease bundleProdStoreRelease
```

### Build the foss channel:

This build needs no `google-services.json`. It does not download Firebase, Google Play services or their Gradle plugins. The server must support phones without push: the app asks it for new messages, about every minute.

```bash
# Unit tests
./gradlew -PtextbeeFoss testDevFossDebugUnitTest

# Prod release
./gradlew -PtextbeeFoss assembleProdFossRelease
```

- With `-PtextbeeFoss`, `foss` is the only channel. Without it, only `direct` and `store` exist. One command cannot build all three.
- For Android Studio, add `textbeeFoss=true` to `~/.gradle/gradle.properties` and sync. Remove it to get the other channels back.
- The prod package name is `com.vernu.sms.foss` unless you set another one. To use your own, pass `-PtextbeeFossApplicationId=com.example.sms`.
- To return to the app after sign-in in the browser, build the dashboard with `NEXT_PUBLIC_DEVICE_LINK_EXTRA_APPS` set to this package name.
- Add this package name to `STORE_ONLY_PACKAGES` on the API. Without it, the app can show an update notice that links to the `direct` download.
- You can install it over a `direct` or `store` build with the same package name and key. The connection stays. Update the server first: an older server can use push for up to 6 more hours.
- Without the release signing values below, the release APK is unsigned. Sign it with your own key before you install it.

### Release signing:
Release builds are signed with the key named by these values:

| Variable | Value |
|----------|-------|
| `TEXTBEE_KEYSTORE_PATH` | Path to the keystore file (relative paths start at `android/`, a leading `~` means your home folder) |
| `TEXTBEE_KEYSTORE_PASSWORD` | Keystore password |
| `TEXTBEE_KEY_ALIAS` | Key alias |
| `TEXTBEE_KEY_PASSWORD` | Key password |

Set them as environment variables, or put them in `android/keystore.properties` (same keys, one `KEY=value` per line). That file is gitignored. Environment variables win over the file.

When a value is missing, release packaging stops with an error that names the missing values. The `foss` channel builds an unsigned APK instead. Debug builds, unit tests and lint do not need them.

#### If you self-host

Sign with your own key. Create a keystore once, from the `android/` folder:

```bash
keytool -genkeypair -v -keystore my-release.jks -alias my-key -keyalg RSA -keysize 2048 -validity 10000
```

Then add the values to `android/keystore.properties`. `keytool` uses one password for the keystore and the key, so both password values are the same:

```properties
TEXTBEE_KEYSTORE_PATH=my-release.jks
TEXTBEE_KEYSTORE_PASSWORD=your-password
TEXTBEE_KEY_ALIAS=my-key
TEXTBEE_KEY_PASSWORD=your-password
```

Keep a backup of the keystore and its password. Android accepts an update only when it has the same key as the installed app. To replace an app signed with another key, uninstall that app first.

The certificate check below is only for official textbee releases. Your certificate has a different digest.

#### Official textbee releases

Sign both channels (`direct` and `store`) with the existing release key. A build signed with another key cannot update an installed app. Its certificate SHA-256 digest starts with `280d3c30` and ends with `af733`.

Before you publish a release build, check the certificate:

```bash
apksigner verify --print-certs app/build/outputs/apk/prodDirect/release/app-prod-direct-release.apk
apksigner verify --print-certs app/build/outputs/apk/prodStore/release/app-prod-store-release.apk
```

Each command must print `Signer #1 certificate SHA-256 digest: 280d3c30...af733`. Stop if it prints anything else.

## Installation

Both variants can be installed simultaneously on the same device since they have different package names:
- Dev app will show as "textbee.dev (Dev)"
- Prod app will show as "textbee.dev"

## Environment Detection

You can detect which environment the app is running in using:
```java
if (BuildConfig.ENVIRONMENT.equals("development")) {
    // Development-specific code
} else {
    // Production code
}
```

## Important Notes

1. **Different Package Names**: Dev and prod apps are completely separate and can coexist
2. **Separate Data**: Each variant maintains its own app data and preferences
3. **Firebase Projects**: Use separate Firebase projects for dev and prod
4. **API Endpoints**: Ensure your backend has corresponding dev/prod endpoints
5. **Testing**: Always test the prod build before releasing

## Troubleshooting

### Build Errors:
- Ensure both `google-services.json` files are properly configured
- Check that package names match between Firebase console and app configuration
- Verify API URLs are accessible

### Firebase Issues:
- Confirm the package name in Firebase matches the variant (`com.vernu.sms.dev` for dev)
- Ensure SHA-1 fingerprints are added to Firebase if using authentication 