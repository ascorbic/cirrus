---
"@getcirrus/oauth-provider": patch
"@getcirrus/pds": patch
---

Command-line and desktop apps that sign in with OAuth through a local callback address can now log in. These apps register a loopback redirect such as `http://127.0.0.1/callback` and listen on whichever port is free, but the PDS compared the port too and refused them with `redirect_uri is not registered for this client`. Any port is now accepted when the app registered a loopback address without one, as on the reference PDS. The rest of the address must still match exactly, and so must the port if the app registered one.
