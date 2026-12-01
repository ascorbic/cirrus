---
"@getcirrus/oauth-provider": minor
---

The OAuth consent screen now makes you tick an "I understand" checkbox before allowing two especially broad permissions:

- Access to every private space you're a member of (a `space:` scope with `authority=*`), including spaces other people own.
- Full control of your identity (`identity:*`), which lets an app change your handle or move your account.

Each gets a red warning explaining the risk, shown at the top of the page. Allow won't work until every box is ticked, and the server rejects approvals that skip it. Deny still works without ticking anything. Other permissions are unchanged.

The consent page layout has also changed so that every action comes after the permissions it approves:

- The page now reads top to bottom: any warnings, then "This app wants to:", then the buttons.
- If you have a passkey, the main button is "Allow with passkey": using the passkey is the approval. It stays disabled, with a "Tick the box above to continue" hint, until any warning boxes are ticked. Signing in with a password is behind a "Use password instead" link, with a "Sign in and allow" button.
- Without a passkey, the password field and "Sign in and allow" appear directly under the permissions.
- Pressing Enter in the password field always allows, never denies. After a wrong password, the passkey option is still offered.
- On narrow screens the buttons stack, with Allow on top.
- The passkey button is also disabled when a requested permission set can't be resolved, matching Allow.

Also fixes the consent page writing the password you entered back into the page's hidden form fields after a failed sign-in.

No changes are needed in existing projects.
