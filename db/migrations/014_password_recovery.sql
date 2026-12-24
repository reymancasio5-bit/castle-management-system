-- A recovery request must never disable the current password or sign out its owner.
ALTER TABLE accounts
  ADD COLUMN must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN recovery_password_hash text,
  ADD COLUMN recovery_expires_at timestamptz,
  ADD CONSTRAINT recovery_expiry CHECK (
    (recovery_password_hash IS NULL) = (recovery_expires_at IS NULL)
  );

-- Only a password change or logout can use a session with this field set.
-- Keep the scrypt hash to reject reuse after consuming the one-time password.
ALTER TABLE sessions ADD COLUMN password_change_hash text;
