# Staff authentication UI (Cognito)

Staff sign-in screens for the AICO portal: sign in, new-password challenge, email confirmation, and forgot/reset password. Wired to Amazon Cognito via Amplify Auth in `apps/portal` (no demo placeholders).

## UI blocks (Essential UI Kit for React)

Tailwind layouts are adapted from Syncfusion’s free, open-source **Essential UI Kit for React**:

| Screen | Source block (Tailwind variant) | GitHub path |
| --- | --- | --- |
| Sign in | **signin-1** | [`ui-blocks/.../signin/signin-1/page.tsx`](https://github.com/syncfusion/essential-ui-kit-for-react/blob/master/ui-blocks/src/app/blocks-section/signin/signin-1/page.tsx) |
| Forgot password | **forgot-password-1** | [`ui-blocks/.../forgot-password/forgot-password-1/page.tsx`](https://github.com/syncfusion/essential-ui-kit-for-react/blob/master/ui-blocks/src/app/blocks-section/forgot-password/forgot-password-1/page.tsx) |
| Set new password (admin invite) | Derived from **signin-1** Tailwind layout | Same signin-1 file |
| Reset password (code + new password) | Derived from **forgot-password-1** | forgot-password-1 + extra fields |
| Confirm sign-up | Derived from **forgot-password-1** (verification code) | forgot-password-1 |

Gallery: https://ej2.syncfusion.com/react/essential-ui-kit/blocks/signin

### License

- **Block markup/layout** (HTML/CSS structure in this feature): free to use per the [Essential UI Kit for React](https://github.com/syncfusion/essential-ui-kit-for-react) repository.
- **Syncfusion React components** (`@syncfusion/ej2-react-inputs`, `@syncfusion/ej2-react-buttons`, etc.): require a [Syncfusion license](https://www.syncfusion.com/sales/products) (this project uses the Community license via `VITE_SYNCFUSION_LICENSE_KEY`).

Demo-only pieces removed: public sign-up, social sign-in, and “remember me” (not used with Cognito in this flow).

## Password visibility and recovery

Every password field uses the Syncfusion TextBox `appendTemplate` with a keyboard-accessible show/hide button. New passwords must be entered twice.

Forgot password uses Amplify Auth `resetPassword` and `confirmResetPassword`. The Cognito user pool recovers accounts through verified email only. New staff users must have `email_verified=true`, as set by `scripts/add-staff-user.sh`. Cognito cannot send a recovery email while a user still has the initial temporary password (`FORCE_CHANGE_PASSWORD`); an administrator can reset that invitation.

## Package

`@aico/feature-staff-auth` — imported by `apps/portal/src/auth/StaffAuthGate.tsx`.

**Production CSS:** Tailwind utilities in this package are listed in `apps/portal/src/styles/tailwind.css` via `@source` (monorepo path to `features/staff-auth/src`). The portal build runs `scripts/assert-staff-auth-tailwind.mjs` so a bad `@source` path cannot ship again.

## Tests

```bash
npm run test:features
```