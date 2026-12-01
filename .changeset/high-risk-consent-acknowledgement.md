---
"@getcirrus/oauth-provider": minor
---

The OAuth consent screen now makes you tick an "I understand" checkbox before allowing two especially broad permissions:

- Access to every private space you're a member of (a `space:` scope with `authority=*`), including spaces other people own.
- Full control of your identity (`identity:*`), which lets an app change your handle or move your account.

Each gets a red warning explaining the risk. Allow and passkey sign-in won't go through until the box is ticked, and the server rejects approvals that skip it. Deny still works without ticking anything. Other permissions are unchanged.

Also fixes the consent page writing the password you entered back into the page's hidden form fields after a failed sign-in.

No changes are needed in existing projects.
