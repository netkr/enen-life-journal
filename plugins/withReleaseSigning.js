/**
 * Expo config plugin: inject the release signing configuration into
 * `android/app/build.gradle` during `expo prebuild`.
 *
 * Design notes:
 * - The keystore and its passwords live OUTSIDE the repository, in
 *   `~/.config/enen-life-journal/release-signing.properties`
 *   (overridable with the ENEN_SIGNING_PROPERTIES environment variable).
 *   No password is ever written into the generated Gradle file; Gradle reads
 *   the credentials from the properties file at configuration time.
 * - A missing properties file / keystore / key fails the Gradle build with a
 *   GradleException on purpose: release builds must never silently fall back
 *   to the debug keystore.
 * - Idempotent: guarded by the `// <enen-release-signing>` sentinel, so
 *   running prebuild repeatedly never duplicates the injected blocks.
 */

const os = require('os');
const path = require('path');
const { withAppBuildGradle } = require('@expo/config-plugins');

const SENTINEL = '// <enen-release-signing>';
const DEFAULT_SIGNING_PROPERTIES_PATH = path.join(
  os.homedir(),
  '.config',
  'enen-life-journal',
  'release-signing.properties'
);
const REQUIRED_KEYS = ['storeFile', 'storePassword', 'keyAlias', 'keyPassword'];

/** Index of the `}` matching the `{` at openBraceIndex (plain depth count). */
function findMatchingBrace(contents, openBraceIndex) {
  let depth = 0;
  for (let i = openBraceIndex; i < contents.length; i += 1) {
    const c = contents[i];
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error('withReleaseSigning: unbalanced braces in android/app/build.gradle');
}

/**
 * Groovy block placed before `android {`. Loads the signing properties file
 * and fails the build when it (or the keystore it points to) is missing.
 * Groovy string interpolation is avoided on purpose (plain concatenation).
 */
function buildPropertiesLoaderBlock() {
  const lines = [
    SENTINEL,
    '// Release signing credentials live outside this repository; see plugins/withReleaseSigning.js.',
    "def enenSigningPropertiesPath = System.getenv(\"ENEN_SIGNING_PROPERTIES\") ?: '" + DEFAULT_SIGNING_PROPERTIES_PATH + "'",
    'def enenSigningPropertiesFile = new File(enenSigningPropertiesPath)',
    'if (!enenSigningPropertiesFile.isFile()) {',
    '    throw new GradleException("Enen release signing: properties file not found: " + enenSigningPropertiesPath + " (create it, or point ENEN_SIGNING_PROPERTIES at the correct file)")',
    '}',
    'def enenSigningProperties = new Properties()',
    'enenSigningPropertiesFile.withInputStream { stream ->',
    '    enenSigningProperties.load(stream)',
    '}',
  ];
  for (const key of REQUIRED_KEYS) {
    lines.push(
      'if (!enenSigningProperties.getProperty("' + key + '")) { ' +
        'throw new GradleException("Enen release signing: missing key: ' + key + ' (in " + enenSigningPropertiesPath + ")") }'
    );
  }
  lines.push(
    'def enenStoreFile = new File(enenSigningProperties.getProperty("storeFile"))',
    'if (!enenStoreFile.isFile()) {',
    '    throw new GradleException("Enen release signing: keystore file not found: " + enenSigningProperties.getProperty("storeFile"))',
    '}'
  );
  return lines.join('\n');
}

/** `release { ... }` block added inside `signingConfigs { ... }`. */
const RELEASE_SIGNING_CONFIG_BLOCK = [
  '        release {',
  '            storeFile enenStoreFile',
  "            storePassword enenSigningProperties.getProperty('storePassword')",
  "            keyAlias enenSigningProperties.getProperty('keyAlias')",
  "            keyPassword enenSigningProperties.getProperty('keyPassword')",
  '        }',
].join('\n');

function injectReleaseSigning(contents) {
  if (contents.includes(SENTINEL)) {
    // Already injected by a previous prebuild run - keep the file as is.
    return contents;
  }

  // 1) Properties loader + hard failure, directly before `android {`.
  const androidMatch = /^android \{/m.exec(contents);
  if (!androidMatch) {
    throw new Error('withReleaseSigning: could not find "android {" in android/app/build.gradle');
  }
  let next =
    contents.slice(0, androidMatch.index) +
    buildPropertiesLoaderBlock() +
    '\n\n' +
    contents.slice(androidMatch.index);

  // 2) `release` signing config inside `signingConfigs { ... }`.
  const scHeader = next.indexOf('signingConfigs {');
  if (scHeader === -1) {
    throw new Error('withReleaseSigning: could not find "signingConfigs {" in android/app/build.gradle');
  }
  const scOpen = next.indexOf('{', scHeader);
  const scClose = findMatchingBrace(next, scOpen);
  const scCloseLineStart = next.lastIndexOf('\n', scClose - 1) + 1;
  next = next.slice(0, scCloseLineStart) + RELEASE_SIGNING_CONFIG_BLOCK + '\n' + next.slice(scCloseLineStart);

  // 3) Point the release buildType at signingConfigs.release (replaces the
  //    template's `signingConfig signingConfigs.debug` inside `release { ... }`).
  const buildTypesIndex = next.indexOf('buildTypes {');
  if (buildTypesIndex === -1) {
    throw new Error('withReleaseSigning: could not find "buildTypes {" in android/app/build.gradle');
  }
  const releaseHeader = next.indexOf('release {', buildTypesIndex);
  if (releaseHeader === -1) {
    throw new Error('withReleaseSigning: could not find "release {" inside buildTypes in android/app/build.gradle');
  }
  const releaseOpen = next.indexOf('{', releaseHeader);
  const releaseClose = findMatchingBrace(next, releaseOpen);
  const releaseBlock = next.slice(releaseOpen, releaseClose);
  const signingLine = /^([ \t]*)signingConfig\b.*$/m.exec(releaseBlock);
  if (signingLine) {
    const absStart = releaseOpen + signingLine.index;
    const absEnd = absStart + signingLine[0].length;
    next = next.slice(0, absStart) + signingLine[1] + 'signingConfig signingConfigs.release' + next.slice(absEnd);
  } else {
    const releaseLineEnd = next.indexOf('\n', releaseHeader);
    next =
      next.slice(0, releaseLineEnd + 1) +
      '            signingConfig signingConfigs.release\n' +
      next.slice(releaseLineEnd + 1);
  }

  return next;
}

const withReleaseSigning = (config) =>
  withAppBuildGradle(config, (modConfig) => {
    modConfig.modResults.contents = injectReleaseSigning(modConfig.modResults.contents);
    return modConfig;
  });

module.exports = withReleaseSigning;
module.exports.injectReleaseSigning = injectReleaseSigning;
