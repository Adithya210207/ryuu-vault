// Builds the signed Android app into release/. Uses JAVA_HOME and ANDROID_HOME, or Android Studio's own copies.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

if (!existsSync(join(homedir(), '.ryuu-vault', 'keystore.properties'))) {
  console.error('The signing key is missing from ~/.ryuu-vault. Put your backup there: an APK signed with another key cannot update the installed app.')
  process.exit(1)
}
const windows = process.platform === 'win32'
const env = {
  ...process.env,
  JAVA_HOME: process.env.JAVA_HOME || 'C:/Program Files/Android/Android Studio/jbr',
  ANDROID_HOME: process.env.ANDROID_HOME || join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk'),
}
const run = spawnSync(windows ? '.\\gradlew.bat' : './gradlew', ['assembleRelease', '--console=plain', '-q'], { cwd: 'android', env, stdio: 'inherit', shell: windows })
if (run.status !== 0) process.exit(run.status ?? 1)
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
mkdirSync('release', { recursive: true })
copyFileSync('android/app/build/outputs/apk/release/app-release.apk', `release/Ryuu-Vault-${version}.apk`)
console.log(`Built release/Ryuu-Vault-${version}.apk`)
