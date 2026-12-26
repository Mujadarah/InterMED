# Native privacy boundaries

Use fictional records during development. Do not enter patient identifiers. Treat favorites, recent queries and exported backups as sensitive. Protect exported files separately from the app. A local reset cannot remove copies already shared.

Keep calculator inputs transient. Do not send search terms, patient information or credentials to analytics, logs or crash reports. Backups can include recent queries even though restore skips them.

Private Shell Test access is account-bound. Email-code sign-in establishes a session whose credential is stored in Keychain. The read-only catalogue path also requires separate permission for the exact identity-only generation. Check session and permission expiry locally before using the verified cache. Remote revocation becomes visible on the next authenticated request. A disconnected device relies on the known local deadlines. Local sign-out deletes the credential and downloaded catalogue without revoking sessions on other devices. Offline lookup sends no per-keystroke requests. Keep catalogue and preference files under iOS file protection. Review file protection, permissions, network requests and privacy disclosures before release.
