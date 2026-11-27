//! Pure Rust authority state machine for recyclable Desktop content units.
//!
//! Enforces single-transition serialization per physical unit, generation
//! fencing, protection-reason gating, shared WebContent PID checking,
//! checkpoint verification, exponential failure backoff, and a bounded
//! payload-free diagnostic ring that survives WebView stalls.

use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

pub(crate) const DEFAULT_CONTENT_UNIT_ID: &str = "transcript-main";
pub(crate) const DIAGNOSTIC_RING_CAPACITY: usize = 64;
pub(crate) const BASE_COOLDOWN_MS: u64 = 60_000;
pub(crate) const MAX_BACKOFF_MS: u64 = 8 * 60_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ContentUnitKind {
    Transcript,
    Browser,
    Artifact,
    Terminal,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ContentUnitLifecycleState {
    Visible,
    Paused,
    Releasing,
    Released,
    Restoring,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ContentUnitProtectionReason {
    Visible,
    Focused,
    ActiveInput,
    ImeComposing,
    DraftWriting,
    DraftUnpersistable,
    AttachmentUnrecoverable,
    ActiveRunConfirmation,
    Recording,
    ActivePty,
    Restoring,
    SharedWebcontentProtected,
}

impl ContentUnitProtectionReason {
    /// Manual user-triggered rebuild may proceed while the unit is visible or
    /// focused, because the user explicitly initiated it on screen, but must
    /// still respect durability, IME, recording, and live-PTY protections.
    pub(crate) fn blocks_manual_rebuild(self) -> bool {
        !matches!(self, Self::Visible | Self::Focused)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ContentUnitBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl ContentUnitBounds {
    pub(crate) fn is_valid(self) -> bool {
        self.x.is_finite()
            && self.y.is_finite()
            && self.width.is_finite()
            && self.height.is_finite()
            && self.width >= 1.0
            && self.height >= 1.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ContentUnitTeardownOutcome {
    Retired,
    Cancelled,
    Protected,
    Cooldown,
    SharedProcessKept,
    ExitTimeout,
    Error,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ContentUnitTeardownReceipt {
    pub unit_id: String,
    pub generation: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checkpoint_id: Option<String>,
    pub requested_at_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unmounted_at_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub webview_closed_at_ms: Option<u64>,
    pub wk_close_invoked: bool,
    pub process_cache_cleared: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_pid: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_start_clock: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_footprint_bytes: Option<u64>,
    pub old_process_exited: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_process_exited_at_ms: Option<u64>,
    pub outcome: ContentUnitTeardownOutcome,
    pub protection_reasons: Vec<ContentUnitProtectionReason>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ContentUnitRestoreOutcome {
    Ready,
    OfflineProjection,
    Timeout,
    Error,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ContentUnitRestoreReceipt {
    pub unit_id: String,
    pub generation: u32,
    pub checkpoint_id: String,
    pub requested_at_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub webview_created_at_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_meaningful_frame_at_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_caught_up_at_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub new_pid: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub new_start_clock: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subscription_revision: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subscription_fence_seq: Option<u64>,
    pub outcome: ContentUnitRestoreOutcome,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ContentUnitTerminationNotice {
    pub unit_id: String,
    pub generation: u32,
    pub webview_label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start_clock: Option<String>,
    pub detected_at_ms: u64,
    pub reason: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ContentUnitDiagnosticEvent {
    pub seq: u64,
    pub timestamp_ms: u64,
    pub unit_id: String,
    pub generation: u32,
    pub action: String,
    pub detail: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ContentUnitNativeSnapshot {
    pub unit_id: String,
    pub kind: ContentUnitKind,
    pub state: ContentUnitLifecycleState,
    pub generation: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_webview_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_pid: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_start_clock: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_footprint_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub committed_checkpoint_id: Option<String>,
    pub protection_reasons: Vec<ContentUnitProtectionReason>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cooldown_until_ms: Option<u64>,
    pub consecutive_failures: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_teardown: Option<ContentUnitTeardownReceipt>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_restore: Option<ContentUnitRestoreReceipt>,
    pub recent_events: Vec<ContentUnitDiagnosticEvent>,
}

pub(crate) struct TeardownAuthInput<'a> {
    pub requested_generation: u32,
    pub expected_label: Option<&'a str>,
    pub checkpoint_id: &'a str,
    pub manual: bool,
    pub now_ms: u64,
    pub shared_protected_labels: &'a [String],
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum TeardownDecision {
    Allow,
    Deny {
        outcome: ContentUnitTeardownOutcome,
        reasons: Vec<ContentUnitProtectionReason>,
        detail: String,
    },
}

pub(crate) struct ContentUnitAuthority {
    pub unit_id: String,
    pub kind: ContentUnitKind,
    pub state: ContentUnitLifecycleState,
    pub generation: u32,
    pub active_webview_label: Option<String>,
    pub active_pid: Option<i32>,
    pub active_start_clock: Option<String>,
    pub active_footprint_bytes: Option<u64>,
    pub bounds: ContentUnitBounds,
    pub committed_checkpoint_id: Option<String>,
    pub protection_reasons: Vec<ContentUnitProtectionReason>,
    pub transition_in_flight: bool,
    pub cooldown_until_ms: Option<u64>,
    pub consecutive_failures: u32,
    pub last_teardown: Option<ContentUnitTeardownReceipt>,
    pub last_restore: Option<ContentUnitRestoreReceipt>,
    next_event_seq: u64,
    events: VecDeque<ContentUnitDiagnosticEvent>,
}

impl Default for ContentUnitAuthority {
    fn default() -> Self {
        Self::new(DEFAULT_CONTENT_UNIT_ID.to_string(), ContentUnitKind::Transcript)
    }
}

impl ContentUnitAuthority {
    pub(crate) fn new(unit_id: String, kind: ContentUnitKind) -> Self {
        Self {
            unit_id,
            kind,
            state: ContentUnitLifecycleState::Released,
            generation: 0,
            active_webview_label: None,
            active_pid: None,
            active_start_clock: None,
            active_footprint_bytes: None,
            bounds: ContentUnitBounds {
                x: 0.0,
                y: 160.0,
                width: 1280.0,
                height: 680.0,
            },
            committed_checkpoint_id: None,
            protection_reasons: Vec::new(),
            transition_in_flight: false,
            cooldown_until_ms: None,
            consecutive_failures: 0,
            last_teardown: None,
            last_restore: None,
            next_event_seq: 1,
            events: VecDeque::with_capacity(DIAGNOSTIC_RING_CAPACITY),
        }
    }

    pub(crate) fn push_event(&mut self, timestamp_ms: u64, action: &str, detail: impl Into<String>) {
        let seq = self.next_event_seq;
        self.next_event_seq = self.next_event_seq.wrapping_add(1);
        self.events.push_back(ContentUnitDiagnosticEvent {
            seq,
            timestamp_ms,
            unit_id: self.unit_id.clone(),
            generation: self.generation,
            action: action.to_string(),
            detail: detail.into(),
        });
        while self.events.len() > DIAGNOSTIC_RING_CAPACITY {
            self.events.pop_front();
        }
    }

    pub(crate) fn begin_mount(
        &mut self,
        bounds: ContentUnitBounds,
        now_ms: u64,
    ) -> Result<(u32, String), String> {
        if !bounds.is_valid() {
            return Err("invalid content unit bounds".to_string());
        }
        if self.transition_in_flight {
            return Err("content unit transition already in flight".to_string());
        }
        self.transition_in_flight = true;
        self.bounds = bounds;
        self.generation += 1;
        let label = format!("content-{}-gen-{}", self.unit_id, self.generation);
        self.state = ContentUnitLifecycleState::Restoring;
        self.push_event(now_ms, "mount", format!("starting {label}"));
        Ok((self.generation, label))
    }

    pub(crate) fn complete_mount(
        &mut self,
        label: String,
        pid: Option<i32>,
        start_clock: Option<String>,
        footprint_bytes: Option<u64>,
        now_ms: u64,
    ) {
        self.active_webview_label = Some(label.clone());
        self.active_pid = pid;
        self.active_start_clock = start_clock;
        self.active_footprint_bytes = footprint_bytes;
        self.transition_in_flight = false;
        self.push_event(
            now_ms,
            "recreate",
            format!("mounted {label} pid={:?}", pid),
        );
    }

    pub(crate) fn abort_mount(&mut self, now_ms: u64, detail: impl Into<String>) {
        self.transition_in_flight = false;
        self.active_pid = None;
        self.active_start_clock = None;
        self.active_footprint_bytes = None;
        self.state = ContentUnitLifecycleState::Failed;
        self.record_failure_backoff(now_ms);
        self.push_event(now_ms, "recreate", detail);
    }

    pub(crate) fn commit_checkpoint(&mut self, checkpoint_id: String, now_ms: u64) {
        self.committed_checkpoint_id = Some(checkpoint_id.clone());
        self.push_event(now_ms, "protection", format!("checkpoint={checkpoint_id}"));
    }

    pub(crate) fn update_protection(
        &mut self,
        reasons: Vec<ContentUnitProtectionReason>,
        now_ms: u64,
    ) {
        let mut deduped = Vec::new();
        for reason in reasons {
            if !deduped.contains(&reason) {
                deduped.push(reason);
            }
        }
        let is_visible = deduped.contains(&ContentUnitProtectionReason::Visible);
        self.protection_reasons = deduped;
        if !self.transition_in_flight
            && self.active_webview_label.is_some()
            && matches!(
                self.state,
                ContentUnitLifecycleState::Visible | ContentUnitLifecycleState::Paused
            )
        {
            self.state = if is_visible {
                ContentUnitLifecycleState::Visible
            } else {
                ContentUnitLifecycleState::Paused
            };
        }
        self.push_event(
            now_ms,
            "protection",
            format!("reasons={}", self.protection_reasons.len()),
        );
    }

    pub(crate) fn authorize_teardown(&mut self, input: TeardownAuthInput<'_>) -> TeardownDecision {
        self.push_event(
            input.now_ms,
            "release-requested",
            format!("gen={} manual={}", input.requested_generation, input.manual),
        );

        if self.transition_in_flight {
            return TeardownDecision::Deny {
                outcome: ContentUnitTeardownOutcome::Cancelled,
                reasons: self.protection_reasons.clone(),
                detail: "another transition is already in flight".to_string(),
            };
        }
        if self.active_webview_label.is_none()
            || self.active_webview_label.as_deref() != input.expected_label
            || self.generation != input.requested_generation
        {
            return TeardownDecision::Deny {
                outcome: ContentUnitTeardownOutcome::Cancelled,
                reasons: self.protection_reasons.clone(),
                detail: format!(
                    "generation/label mismatch (requested gen {}, current gen {}, expected label {:?}, active {:?})",
                    input.requested_generation,
                    self.generation,
                    input.expected_label,
                    self.active_webview_label
                ),
            };
        }
        if input.checkpoint_id.trim().is_empty()
            || self.committed_checkpoint_id.as_deref() != Some(input.checkpoint_id)
        {
            return TeardownDecision::Deny {
                outcome: ContentUnitTeardownOutcome::Protected,
                reasons: vec![ContentUnitProtectionReason::DraftUnpersistable],
                detail: "checkpoint missing or not yet confirmed".to_string(),
            };
        }
        let blocking: Vec<ContentUnitProtectionReason> = self
            .protection_reasons
            .iter()
            .copied()
            .filter(|reason| !input.manual || reason.blocks_manual_rebuild())
            .collect();
        if !blocking.is_empty() {
            return TeardownDecision::Deny {
                outcome: ContentUnitTeardownOutcome::Protected,
                reasons: blocking,
                detail: "content unit is protected".to_string(),
            };
        }
        if !input.manual {
            if let Some(until) = self.cooldown_until_ms {
                if input.now_ms < until {
                    return TeardownDecision::Deny {
                        outcome: ContentUnitTeardownOutcome::Cooldown,
                        reasons: Vec::new(),
                        detail: format!("cooldown active until {until}"),
                    };
                }
            }
        }
        if !input.shared_protected_labels.is_empty() {
            return TeardownDecision::Deny {
                outcome: ContentUnitTeardownOutcome::SharedProcessKept,
                reasons: vec![ContentUnitProtectionReason::SharedWebcontentProtected],
                detail: format!(
                    "shared WebContent process with protected webviews: {}",
                    input.shared_protected_labels.join(",")
                ),
            };
        }

        self.transition_in_flight = true;
        self.state = ContentUnitLifecycleState::Releasing;
        TeardownDecision::Allow
    }

    pub(crate) fn complete_teardown(&mut self, receipt: ContentUnitTeardownReceipt, now_ms: u64) {
        self.transition_in_flight = false;
        self.active_webview_label = None;
        self.active_pid = None;
        self.active_start_clock = None;
        self.active_footprint_bytes = None;
        match receipt.outcome {
            ContentUnitTeardownOutcome::Retired => {
                self.state = ContentUnitLifecycleState::Released;
                self.consecutive_failures = 0;
                self.cooldown_until_ms = Some(now_ms.saturating_add(BASE_COOLDOWN_MS));
                self.push_event(
                    now_ms,
                    "release-retired",
                    format!("oldPid={:?} exited=true", receipt.old_pid),
                );
            }
            ContentUnitTeardownOutcome::ExitTimeout => {
                self.state = ContentUnitLifecycleState::Released;
                self.record_failure_backoff(now_ms);
                self.push_event(
                    now_ms,
                    "release-timeout",
                    format!("oldPid={:?} still alive at deadline", receipt.old_pid),
                );
            }
            _ => {
                self.state = ContentUnitLifecycleState::Failed;
                self.record_failure_backoff(now_ms);
                self.push_event(
                    now_ms,
                    "release-denied",
                    receipt.reason.clone().unwrap_or_else(|| "teardown error".to_string()),
                );
            }
        }
        self.last_teardown = Some(receipt);
    }

    pub(crate) fn record_denied_teardown(
        &mut self,
        receipt: ContentUnitTeardownReceipt,
        now_ms: u64,
    ) {
        self.push_event(
            now_ms,
            "release-denied",
            receipt
                .reason
                .clone()
                .unwrap_or_else(|| format!("{:?}", receipt.outcome)),
        );
        self.last_teardown = Some(receipt);
    }

    pub(crate) fn record_restore(
        &mut self,
        receipt: ContentUnitRestoreReceipt,
        now_ms: u64,
    ) -> Result<(), String> {
        if self.transition_in_flight
            || self.active_webview_label.is_none()
            || self.state != ContentUnitLifecycleState::Restoring
        {
            return Err(format!(
                "restore receipt rejected in state {:?} (in_flight={}, active_label={:?})",
                self.state, self.transition_in_flight, self.active_webview_label
            ));
        }
        if receipt.generation != self.generation {
            return Err(format!(
                "stale restore receipt (got gen {}, expected gen {})",
                receipt.generation, self.generation
            ));
        }
        if let Some(pid) = receipt.new_pid {
            self.active_pid = Some(pid);
        }
        if let Some(ref clock) = receipt.new_start_clock {
            self.active_start_clock = Some(clock.clone());
        }
        self.state = match receipt.outcome {
            ContentUnitRestoreOutcome::Ready | ContentUnitRestoreOutcome::OfflineProjection => {
                ContentUnitLifecycleState::Visible
            }
            ContentUnitRestoreOutcome::Timeout | ContentUnitRestoreOutcome::Error => {
                self.record_failure_backoff(now_ms);
                ContentUnitLifecycleState::Failed
            }
        };
        self.push_event(
            now_ms,
            "restore-ready",
            format!("gen={} outcome={:?}", receipt.generation, receipt.outcome),
        );
        self.last_restore = Some(receipt);
        Ok(())
    }

    pub(crate) fn record_termination(
        &mut self,
        detected_at_ms: u64,
        reason: &str,
    ) -> Option<ContentUnitTerminationNotice> {
        if self.transition_in_flight {
            return None;
        }
        let label = self.active_webview_label.clone()?;
        let notice = ContentUnitTerminationNotice {
            unit_id: self.unit_id.clone(),
            generation: self.generation,
            webview_label: label.clone(),
            pid: self.active_pid,
            start_clock: self.active_start_clock.clone(),
            detected_at_ms,
            reason: reason.to_string(),
        };
        self.state = ContentUnitLifecycleState::Failed;
        self.active_pid = None;
        self.active_start_clock = None;
        self.active_footprint_bytes = None;
        self.push_event(
            detected_at_ms,
            "terminated",
            format!("{label} reason={reason}"),
        );
        Some(notice)
    }

    pub(crate) fn snapshot(&self) -> ContentUnitNativeSnapshot {
        ContentUnitNativeSnapshot {
            unit_id: self.unit_id.clone(),
            kind: self.kind,
            state: self.state,
            generation: self.generation,
            active_webview_label: self.active_webview_label.clone(),
            active_pid: self.active_pid,
            active_start_clock: self.active_start_clock.clone(),
            active_footprint_bytes: self.active_footprint_bytes,
            committed_checkpoint_id: self.committed_checkpoint_id.clone(),
            protection_reasons: self.protection_reasons.clone(),
            cooldown_until_ms: self.cooldown_until_ms,
            consecutive_failures: self.consecutive_failures,
            last_teardown: self.last_teardown.clone(),
            last_restore: self.last_restore.clone(),
            recent_events: self.events.iter().cloned().collect(),
        }
    }

    fn record_failure_backoff(&mut self, now_ms: u64) {
        self.consecutive_failures = self.consecutive_failures.saturating_add(1);
        let shift = self.consecutive_failures.saturating_sub(1).min(4);
        let backoff = BASE_COOLDOWN_MS
            .saturating_mul(1u64 << shift)
            .min(MAX_BACKOFF_MS);
        self.cooldown_until_ms = Some(now_ms.saturating_add(backoff));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_bounds() -> ContentUnitBounds {
        ContentUnitBounds {
            x: 0.0,
            y: 160.0,
            width: 1280.0,
            height: 680.0,
        }
    }

    #[test]
    fn serializes_mount_and_teardown_and_rejects_missing_checkpoint() {
        let mut auth = ContentUnitAuthority::default();
        let (gen1, label1) = auth.begin_mount(sample_bounds(), 1_000).expect("mount");
        assert_eq!(gen1, 1);
        assert!(auth.begin_mount(sample_bounds(), 1_001).is_err());
        auth.complete_mount(label1, Some(1001), Some("99".into()), Some(2_000), 1_050);

        // Missing committed checkpoint must fail closed.
        let denied = auth.authorize_teardown(TeardownAuthInput {
            requested_generation: 1,
            expected_label: Some("content-transcript-main-gen-1"),
            checkpoint_id: "cp-1",
            manual: true,
            now_ms: 2_000,
            shared_protected_labels: &[],
        });
        assert!(matches!(
            denied,
            TeardownDecision::Deny {
                outcome: ContentUnitTeardownOutcome::Protected,
                ..
            }
        ));
    }

    #[test]
    fn manual_rebuild_overrides_visible_and_focused_but_never_ime_or_unpersistable_draft() {
        let mut auth = ContentUnitAuthority::default();
        let (_, label) = auth.begin_mount(sample_bounds(), 1_000).expect("mount");
        auth.complete_mount(label.clone(), Some(1001), Some("99".into()), Some(2_000), 1_050);
        auth.commit_checkpoint("cp-1".into(), 1_100);
        auth.update_protection(
            vec![
                ContentUnitProtectionReason::Visible,
                ContentUnitProtectionReason::Focused,
            ],
            1_200,
        );

        // Automatic teardown is blocked by Visible + Focused.
        let auto = auth.authorize_teardown(TeardownAuthInput {
            requested_generation: 1,
            expected_label: Some(label.as_str()),
            checkpoint_id: "cp-1",
            manual: false,
            now_ms: 2_000,
            shared_protected_labels: &[],
        });
        assert!(matches!(
            auto,
            TeardownDecision::Deny {
                outcome: ContentUnitTeardownOutcome::Protected,
                ..
            }
        ));

        // IME composing blocks even manual rebuild.
        auth.update_protection(
            vec![
                ContentUnitProtectionReason::Visible,
                ContentUnitProtectionReason::ImeComposing,
            ],
            1_300,
        );
        let manual_ime = auth.authorize_teardown(TeardownAuthInput {
            requested_generation: 1,
            expected_label: Some(label.as_str()),
            checkpoint_id: "cp-1",
            manual: true,
            now_ms: 2_100,
            shared_protected_labels: &[],
        });
        assert!(matches!(
            manual_ime,
            TeardownDecision::Deny {
                outcome: ContentUnitTeardownOutcome::Protected,
                ..
            }
        ));

        // Removing IME leaves only Visible -> manual rebuild allowed.
        auth.update_protection(vec![ContentUnitProtectionReason::Visible], 1_400);
        let manual_ok = auth.authorize_teardown(TeardownAuthInput {
            requested_generation: 1,
            expected_label: Some(label.as_str()),
            checkpoint_id: "cp-1",
            manual: true,
            now_ms: 2_200,
            shared_protected_labels: &[],
        });
        assert_eq!(manual_ok, TeardownDecision::Allow);
    }

    #[test]
    fn shared_protected_webcontent_pid_blocks_process_teardown() {
        let mut auth = ContentUnitAuthority::default();
        let (_, label) = auth.begin_mount(sample_bounds(), 1_000).expect("mount");
        auth.complete_mount(label.clone(), Some(4242), Some("777".into()), Some(100), 1_010);
        auth.commit_checkpoint("cp-1".into(), 1_020);

        let shared = vec!["shell".to_string()];
        let decision = auth.authorize_teardown(TeardownAuthInput {
            requested_generation: 1,
            expected_label: Some(label.as_str()),
            checkpoint_id: "cp-1",
            manual: true,
            now_ms: 2_000,
            shared_protected_labels: &shared,
        });
        assert!(matches!(
            decision,
            TeardownDecision::Deny {
                outcome: ContentUnitTeardownOutcome::SharedProcessKept,
                ..
            }
        ));
    }

    #[test]
    fn enforces_generation_fence_on_restore_and_bounds_diagnostic_ring() {
        let mut auth = ContentUnitAuthority::default();
        let (_, label) = auth.begin_mount(sample_bounds(), 1_000).expect("mount");
        auth.complete_mount(label, Some(10), Some("1".into()), Some(50), 1_010);

        let make_receipt = |generation: u32| ContentUnitRestoreReceipt {
            unit_id: DEFAULT_CONTENT_UNIT_ID.to_string(),
            generation,
            checkpoint_id: "cp-1".to_string(),
            requested_at_ms: 1_000,
            webview_created_at_ms: Some(1_010),
            first_meaningful_frame_at_ms: Some(1_050),
            host_caught_up_at_ms: Some(1_060),
            new_pid: Some(10),
            new_start_clock: Some("1".into()),
            subscription_revision: Some(2),
            subscription_fence_seq: Some(10),
            outcome: ContentUnitRestoreOutcome::Ready,
            reason: None,
        };
        assert!(auth.record_restore(make_receipt(99), 1_070).is_err());
        assert!(auth.record_restore(make_receipt(1), 1_071).is_ok());
        // Late restore for same generation after termination or release must be rejected.
        assert!(auth.record_termination(1_080, "crashed").is_some());
        assert!(auth.record_restore(make_receipt(1), 1_090).is_err());

        for idx in 0..(DIAGNOSTIC_RING_CAPACITY + 20) {
            auth.push_event(2_000 + idx as u64, "bounds", format!("tick-{idx}"));
        }
        assert_eq!(auth.snapshot().recent_events.len(), DIAGNOSTIC_RING_CAPACITY);
    }

    #[test]
    fn denies_teardown_on_expected_label_mismatch_without_wedging_transition() {
        let mut auth = ContentUnitAuthority::default();
        let (_, label) = auth.begin_mount(sample_bounds(), 1_000).expect("mount");
        auth.complete_mount(label, Some(10), Some("1".into()), Some(50), 1_010);
        auth.commit_checkpoint("cp-1".into(), 1_020);
        let denied = auth.authorize_teardown(TeardownAuthInput {
            requested_generation: 1,
            expected_label: None,
            checkpoint_id: "cp-1",
            manual: false,
            now_ms: 2_000,
            shared_protected_labels: &[],
        });
        assert!(matches!(
            denied,
            TeardownDecision::Deny {
                outcome: ContentUnitTeardownOutcome::Cancelled,
                ..
            }
        ));
        assert!(!auth.transition_in_flight);
    }

    #[test]
    fn applies_exponential_backoff_on_exit_timeout() {
        let mut auth = ContentUnitAuthority::default();
        let (_, label) = auth.begin_mount(sample_bounds(), 1_000).expect("mount");
        auth.complete_mount(label.clone(), Some(10), Some("1".into()), Some(50), 1_010);
        auth.commit_checkpoint("cp-1".into(), 1_020);
        assert_eq!(
            auth.authorize_teardown(TeardownAuthInput {
                requested_generation: 1,
                expected_label: Some(label.as_str()),
                checkpoint_id: "cp-1",
                manual: false,
                now_ms: 2_000,
                shared_protected_labels: &[],
            }),
            TeardownDecision::Allow
        );
        auth.complete_teardown(
            ContentUnitTeardownReceipt {
                unit_id: DEFAULT_CONTENT_UNIT_ID.to_string(),
                generation: 1,
                checkpoint_id: Some("cp-1".into()),
                requested_at_ms: 2_000,
                unmounted_at_ms: None,
                webview_closed_at_ms: Some(2_010),
                wk_close_invoked: true,
                process_cache_cleared: true,
                old_pid: Some(10),
                old_start_clock: Some("1".into()),
                old_footprint_bytes: Some(50),
                old_process_exited: false,
                old_process_exited_at_ms: None,
                outcome: ContentUnitTeardownOutcome::ExitTimeout,
                protection_reasons: Vec::new(),
                reason: Some("timed out".into()),
            },
            7_000,
        );
        assert_eq!(auth.consecutive_failures, 1);
        assert_eq!(auth.cooldown_until_ms, Some(7_000 + BASE_COOLDOWN_MS));
    }
}
