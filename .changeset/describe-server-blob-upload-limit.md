---
"@getcirrus/pds": patch
---

`com.atproto.server.describeServer` now reports `blobUploadLimit`, the largest blob `uploadBlob` accepts (60 MB), so apps can check a file's size before uploading it. No changes are needed in existing projects.
