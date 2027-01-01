//! Read the first-party DeepSeek Harness account without copying its grant
//! into CodexBar's settings. Harness owns sign-in, sign-out, and refresh.

use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use reqwest::header::HeaderValue;

use super::BalanceResponse;
use super::platform_balance::{PLATFORM_USER_SUMMARY_URL, fetch_user_summary};
use crate::core::{ProviderError, credentialed_http_client_builder};

const PLATFORM_ORIGIN: &str = "https://platform.deepseek.com";
const ACCOUNT_RECORD: &str = "  deepseek-account-platform/default:";
const MAX_CREDENTIAL_BYTES: u64 = 1024 * 1024;

pub(super) async fn fetch_balance() -> Result<BalanceResponse, ProviderError> {
    let grant = tokio::task::spawn_blocking(load_grant)
        .await
        .map_err(|_| {
            ProviderError::Other("Could not load the DeepSeek Harness account".into())
        })??;
    let client = credentialed_http_client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()?;

    fetch_user_summary(
        client
            .get(PLATFORM_USER_SUMMARY_URL)
            .header("x-dsh-auth-token", grant)
            .header("x-client-bundle-id", "")
            .header(
                "x-client-platform",
                if cfg!(windows) { "desktop-win" } else { "web" },
            )
            .header("x-client-locale", "en_US")
            .header(
                "x-client-timezone-offset",
                chrono::Local::now().offset().local_minus_utc().to_string(),
            ),
    )
    .await
}

fn load_grant() -> Result<HeaderValue, ProviderError> {
    let home = std::env::var_os("DSH_HOME")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|home| home.join(".dsh")))
        .ok_or_else(sign_in_required)?;
    read_grant(&home.join(".credentials.yaml"))
}

fn sign_in_required() -> ProviderError {
    ProviderError::NotInstalled("Sign in to your account in DeepSeek Harness, then refresh.".into())
}

fn read_grant(path: &Path) -> Result<HeaderValue, ProviderError> {
    let file = File::open(path).map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => sign_in_required(),
        _ => ProviderError::Other("Could not read the DeepSeek Harness credential store".into()),
    })?;
    let mut document = String::new();
    let size = file
        .take(MAX_CREDENTIAL_BYTES + 1)
        .read_to_string(&mut document)
        .map_err(|_| ProviderError::Parse("Invalid DeepSeek Harness credential store".into()))?;
    if size as u64 > MAX_CREDENTIAL_BYTES {
        return Err(ProviderError::Parse(
            "DeepSeek Harness credential store is too large".into(),
        ));
    }
    parse_grant(&document).ok_or_else(sign_in_required)
}

// The Harness local provider writes a versioned block map. Read only the
// exact account grant record and never use siblings, credential refs, or a
// grant issued by a private deployment.
fn parse_grant(document: &str) -> Option<HeaderValue> {
    let mut lines = document.trim_start_matches('\u{feff}').lines();
    if lines.next()?.trim_end() != "version: 1" {
        return None;
    }
    let mut records = lines
        .skip_while(|line| line.trim_end() != "records:")
        .skip(1)
        .take_while(|line| line.starts_with(' ') || line.trim().is_empty());
    records.find(|line| line.trim_end() == ACCOUNT_RECORD)?;
    let mut record = records
        .by_ref()
        .take_while(|line| line.starts_with("    ") || line.trim().is_empty());
    record.find(|line| line.trim_end() == "    kind: grant")?;
    record.find(|line| line.trim_end() == "    payload:")?;
    let mut version = None;
    let mut issuer = None;
    let mut token = None;
    for line in record.take_while(|line| line.starts_with("      ") || line.trim().is_empty()) {
        if let Some(value) = line.strip_prefix("      version:") {
            version = Some(value.trim());
        }
        if let Some(value) = line.strip_prefix("      issuer:") {
            issuer = Some(value.trim().trim_matches(['\'', '"']));
        }
        if let Some(value) = line.strip_prefix("      token:") {
            token = Some(value.trim().trim_matches(['\'', '"']));
        }
    }
    let token = token?;
    if version != Some("1")
        || issuer?.trim_end_matches('/') != PLATFORM_ORIGIN
        || token.len() < 20
        || !token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._+-/=".contains(&byte))
    {
        return None;
    }
    let mut value = HeaderValue::from_str(token).ok()?;
    value.set_sensitive(true);
    Some(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    const STORE: &str = "version: 1\nrecords:\n  deepseek-account-platform/device:\n    kind: grant\n    payload:\n      id: device-id\n  deepseek-account-platform/default:\n    kind: grant\n    payload:\n      version: 1\n      token: 'example-grant.for-testing-only'\n      issuer: https://platform.deepseek.com\nrefs:\n  DEEPSEEK_API_KEY: not-a-grant\n";

    #[test]
    fn reads_only_the_local_first_party_grant() {
        let header = parse_grant(&STORE.replace('\n', "\r\n")).unwrap();
        assert!(header.is_sensitive());
        assert_eq!(header, "example-grant.for-testing-only");
        assert!(parse_grant(&STORE.replace("/default:", "/other:")).is_none());
        assert!(parse_grant(&STORE.replace(PLATFORM_ORIGIN, "https://example.test")).is_none());
    }

    #[test]
    fn rejects_missing_or_invalid_grants() {
        assert!(parse_grant(&STORE.replace("records:", "archive:")).is_none());
        assert!(
            parse_grant(&STORE.replace("example-grant.for-testing-only", "invalid token"))
                .is_none()
        );
        let incomplete = STORE.replace("      issuer:", "  other:\n    payload:\n      issuer:");
        assert!(parse_grant(&incomplete).is_none());
    }
}
