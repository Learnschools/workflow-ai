#!/usr/bin/env bash
# Creates the release signing key for WorkFlow AI. Run once and keep the file
# and passwords safe: Google Play needs the same key for every future update.
set -euo pipefail
OUT="${1:-workflow-ai-release.jks}"
read -rsp "Choose a keystore password: " PASS; echo
keytool -genkeypair -v -keystore "$OUT" -alias workflowai -keyalg RSA -keysize 4096 -validity 10000 \
  -storepass "$PASS" -keypass "$PASS" -dname "CN=WorkFlow AI"
echo
echo "Created $OUT. Add these GitHub repository secrets (Settings > Secrets and variables > Actions):"
echo "  WF_KEYSTORE_BASE64   = output of: base64 -w0 $OUT"
echo "  WF_KEYSTORE_PASSWORD = the password you chose"
echo "  WF_KEY_ALIAS         = workflowai"
echo "  WF_KEY_PASSWORD      = the password you chose"
echo "Then print the SHA-1 for the Google OAuth client with:"
echo "  keytool -list -v -keystore $OUT -alias workflowai"
