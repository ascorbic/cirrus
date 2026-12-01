---
"@getcirrus/oauth-provider": minor
---

The OAuth consent screen now makes you tick an "I understand" checkbox before allowing two especially broad permissions:

- Access to every private space you're a member of (a `space:` scope with `authority=*`), including spaces other people own.
- Full control of your identity (`identity:*`), which lets an app change your handle or move your account.

Each gets a red warning explaining the risk, shown at the top of the page above the sign-in options. The passkey button stays disabled, with a "Tick the box above to continue" hint, until every box is ticked, and the password form won't submit until then either. The server also rejects approvals that skip it. Deny still works without ticking anything. Other permissions are unchanged.

The sign-in buttons now say what they do: "Sign in with passkey and allow" and "Sign in and allow", since signing in on this page grants the app access. The passkey button is also disabled when a requested permission set can't be resolved, matching the Allow button.

Also fixes the consent page writing the password you entered back into the page's hidden form fields after a failed sign-in.

No changes are needed in existing projects.
