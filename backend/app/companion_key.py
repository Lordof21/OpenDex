"""Whose signature the phone app must carry: the SHA-256 of the signing certificate, 64 lower-case hex digits.

It is written here and not only in vendor/opendex-mobile.json, so that a changed file beside OpenDeX cannot name another signer.
scripts/build_mobile.py refuses to build with another key. Empty until the maintainer has made the key
(docs/BUILD_AND_RELEASE.md, "The phone app"); OpenDeX then has no app to offer."""

CERT_SHA256 = "2f310655917135460054474d17fef4e05760da613746917eea770dd0a203bb61"
