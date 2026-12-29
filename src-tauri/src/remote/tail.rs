//! The end of a chat, for a phone: a long one is tens of megabytes (a running chat's stream has
//! every word as its own line), of which a screen shows the last few kilobytes. What is cut is
//! asked for again, with more room, when the reader scrolls up to it. What stays reads as the
//! whole would (`reduceLine` and `replayTranscript` in `src/chat/model.ts`): words streamed one
//! by one are joined, and what the cut part left standing (a question, a queued prompt) is kept.

use std::collections::{HashMap, HashSet};

use serde::Deserialize;
use serde_json::{json, Value};

/// What a tool's result keeps on a phone, in characters; the rest is counted (`logitMore`).
const RESULT_CHARS: usize = 4_000;

/// A chat's lines cut to their end.
#[derive(Debug, Default, PartialEq)]
pub struct Tail {
    pub lines: Vec<String>,
    /// There is more before them.
    pub more: bool,
    /// About how much of the room they took.
    pub cost: usize,
}

#[derive(Deserialize, Default)]
struct Id {
    #[serde(default)]
    request_id: Option<String>,
}

#[derive(Deserialize, Default)]
struct Kind {
    #[serde(rename = "type", default)]
    kind: Option<String>,
}

/// What `message` says of itself: an API message, or what a window sent (`logit_sent`).
#[derive(Deserialize, Default)]
struct Message {
    #[serde(rename = "type", default)]
    kind: Option<String>,
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    uuid: Option<String>,
    #[serde(rename = "shouldQuery", default)]
    should_query: Option<bool>,
    #[serde(default)]
    response: Option<Id>,
}

/// The few fields the cut goes by, read without building the line.
#[derive(Deserialize, Default)]
struct Head {
    #[serde(rename = "type", default)]
    kind: Option<String>,
    #[serde(default)]
    subtype: Option<String>,
    #[serde(default)]
    parent_tool_use_id: Option<String>,
    #[serde(rename = "logitAgent", default)]
    agent: Option<String>,
    #[serde(rename = "isSidechain", default)]
    sidechain: Option<bool>,
    #[serde(rename = "isMeta", default)]
    meta: Option<bool>,
    #[serde(default)]
    event: Option<Kind>,
    #[serde(default)]
    message: Option<Message>,
    #[serde(default)]
    response: Option<Id>,
    #[serde(default)]
    request_id: Option<String>,
    #[serde(default)]
    command_uuid: Option<String>,
    #[serde(default)]
    state: Option<String>,
}

impl Head {
    fn of(line: &str) -> Self {
        serde_json::from_str(line).unwrap_or_default()
    }

    fn is(&self, kind: &str) -> bool {
        self.kind.as_deref() == Some(kind)
    }

    /// A sub-agent's own traffic: the phone draws its call, never its chat.
    fn aside(&self) -> bool {
        self.parent_tool_use_id.is_some() || self.agent.is_some() || self.sidechain == Some(true)
    }

    fn event(&self) -> Option<&str> {
        self.event.as_ref()?.kind.as_deref()
    }

    /// The id of the prompt this line sent, if it is one.
    fn prompt(&self) -> Option<&str> {
        let m = self.message.as_ref().filter(|_| self.is("logit_sent"))?;
        (m.kind.as_deref() == Some("user") && m.should_query != Some(false))
            .then(|| m.uuid.as_deref().unwrap_or(""))
    }

    /// The question this line answered, if it answers one.
    fn answered(&self) -> Option<&str> {
        let m = self.message.as_ref().filter(|_| self.is("logit_sent"))?;
        m.response.as_ref()?.request_id.as_deref()
    }

    /// The id of the request this line answers (`control_response`).
    fn reply(&self) -> &str {
        let r = self
            .response
            .as_ref()
            .filter(|_| self.is("control_response"));
        r.and_then(|r| r.request_id.as_deref()).unwrap_or("")
    }
}

/// A line as the phone reads it; None for one it draws nothing of. `live`: Claude's stream, not
/// its transcript.
pub fn lean(line: &str, live: bool) -> Option<String> {
    let Ok(Value::Object(mut m)) = serde_json::from_str::<Value>(line) else {
        return Some(line.to_string());
    };
    let kind = m
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if ["parent_tool_use_id", "logitAgent"]
        .iter()
        .any(|k| m.get(*k).is_some_and(Value::is_string))
        || m.get("isSidechain") == Some(&Value::Bool(true))
    {
        return None;
    }
    match kind.as_str() {
        "stream_event" if m["event"]["delta"]["type"] == "signature_delta" => return None,
        "control_response" => {
            let id = m["response"]["request_id"].as_str().unwrap_or("");
            // The context's measure and the commands Claude offers: the phone draws neither.
            if id.starts_with("usage-") {
                return None;
            }
            if id.starts_with("init-") {
                m["response"]["response"] = json!({});
            }
        }
        "assistant" | "user" => {
            let mut noise = vec![
                "toolUseResult",
                "tool_use_result",
                "wireToolInputs",
                "parentUuid",
                "logicalParentUuid",
                "sourceToolAssistantUUID",
                "promptId",
                "requestId",
                "request_id",
                "sessionId",
                "session_id",
                "cwd",
                "version",
                "gitBranch",
            ];
            if live {
                noise.push("uuid");
            }
            for key in noise {
                m.remove(key);
            }
        }
        _ => {}
    }
    if let Some(parts) = m
        .get_mut("message")
        .and_then(|message| message.get_mut("content"))
        .and_then(Value::as_array_mut)
    {
        for part in parts {
            match part["type"].as_str() {
                Some("thinking") => {
                    part.as_object_mut().map(|p| p.remove("signature"));
                }
                Some("tool_result") => cut_result(part),
                _ => {}
            }
        }
    }
    let mut v = Value::Object(m);
    super::pictures::shrink(&mut v);
    Some(v.to_string())
}

/// A tool's result cut to `RESULT_CHARS`, saying how much more there is.
fn cut_result(part: &mut Value) {
    // Pictures left in it (what `seen.rs` could not write) stay as they are.
    if part["content"]
        .as_array()
        .is_some_and(|items| items.iter().any(|i| i["type"] != "text"))
    {
        return;
    }
    let text = match &part["content"] {
        Value::String(s) => s.clone(),
        Value::Array(items) => {
            let texts = items.iter().filter_map(|i| i["text"].as_str());
            texts
                .filter(|t| !t.is_empty())
                .collect::<Vec<_>>()
                .join("\n")
        }
        _ => return,
    };
    let (kept, more) = crate::chat::cut_utf16(&text, RESULT_CHARS);
    let more = more as u64 + part["logitMore"].as_u64().unwrap_or(0);
    part["content"] = kept.into();
    if more > 0 {
        part["logitMore"] = more.into();
    }
}

/// Words streamed one by one, joined: the same block written in one go.
#[derive(Default)]
struct Joined {
    out: Vec<String>,
    /// The delta being joined, by its block and type.
    open: Option<(u64, &'static str, String)>,
}

impl Joined {
    fn flush(&mut self) {
        if let Some((index, field, text)) = self.open.take() {
            let kind = match field {
                "text" => "text_delta",
                "thinking" => "thinking_delta",
                _ => "input_json_delta",
            };
            let delta = json!({ "type": kind, field: text });
            let event = json!({ "type": "content_block_delta", "index": index, "delta": delta });
            let line = json!({ "type": "stream_event", "event": event });
            self.out.push(line.to_string());
        }
    }

    fn delta(&mut self, line: &str) {
        let v: Value = serde_json::from_str(line).unwrap_or_default();
        let (event, delta) = (&v["event"], &v["event"]["delta"]);
        let field = match delta["type"].as_str() {
            Some("text_delta") => "text",
            Some("thinking_delta") => "thinking",
            Some("input_json_delta") => "partial_json",
            // A signature, a citation: never drawn.
            _ => return,
        };
        let (Some(index), Some(text)) = (event["index"].as_u64(), delta[field].as_str()) else {
            return;
        };
        match &mut self.open {
            Some((at, f, so_far)) if *at == index && *f == field => so_far.push_str(text),
            _ => {
                self.flush();
                self.open = Some((index, field, text.to_string()));
            }
        }
    }

    fn push(&mut self, line: String) {
        self.flush();
        self.out.push(line);
    }
}

/// The end of what a running Claude said since it started, in about `room` characters. Cut only
/// where a message or a prompt starts.
pub fn replay(lines: &[String], room: usize) -> Tail {
    let heads: Vec<Head> = lines.iter().map(|l| Head::of(l)).collect();
    let starts = |h: &Head| h.prompt().is_some() || h.event() == Some("message_start");
    let (mut cost, mut cut) = (0, 0);
    for (i, h) in heads.iter().enumerate().rev().filter(|(_, h)| !h.aside()) {
        cost += match h.event() {
            // Its words, without the line around each.
            Some(_) => lines[i].len().saturating_sub(200),
            None if h.is("control_response") => 0,
            // A long result or picture is cut down on its way.
            None => lines[i].len().min(2 * RESULT_CHARS),
        };
        if cost >= room && starts(h) {
            cut = i;
            break;
        }
    }
    let mut out = Joined::default();
    for i in standing(
        &heads[..cut],
        lines,
        heads.get(cut).is_some_and(|h| h.prompt().is_none()),
    ) {
        if let Some(line) = lean(&lines[i], true) {
            out.push(line);
        }
    }
    for (line, h) in lines[cut..].iter().zip(&heads[cut..]) {
        if h.aside() {
            continue;
        }
        if h.event() == Some("content_block_delta") {
            out.delta(line);
        } else if let Some(line) = lean(line, true) {
            out.push(line);
        }
    }
    out.flush();
    Tail {
        lines: out.out,
        more: heads[..cut].iter().any(|h| !h.aside() && starts(h)),
        cost,
    }
}

/// Of the lines cut off, those whose effect still stands where the rest starts: the session, its
/// tasks, the prompt being answered (`midway`), prompts still queued, questions not answered.
fn standing(heads: &[Head], lines: &[String], midway: bool) -> Vec<usize> {
    let mut keep: Vec<usize> = Vec::new();
    let mut asked: HashMap<&str, usize> = HashMap::new();
    let mut prompts: Vec<(usize, &str)> = Vec::new();
    // The last prompt Claude said it started: its line, and the prompt's own.
    let (mut started, mut current): (Option<usize>, Option<usize>) = (None, None);
    let (mut init, mut ready) = (None, None);
    for (i, h) in heads.iter().enumerate().filter(|(_, h)| !h.aside()) {
        if let Some(id) = h.prompt() {
            prompts.push((i, id));
        } else if let Some(id) = h.answered() {
            asked.remove(id);
        }
        match h.kind.as_deref() {
            Some("system") => match h.subtype.as_deref() {
                Some("init") => init = Some(i),
                Some("task_started" | "task_notification") => keep.push(i),
                _ => {}
            },
            Some("logit_relay") => keep.push(i),
            Some("control_response") if h.reply().starts_with("init-") => ready = Some(i),
            Some("control_response") if h.reply().starts_with("unqueue-") => keep.push(i),
            Some("control_request") if h.subtype.is_none() => {
                asked.insert(h.request_id.as_deref().unwrap_or(""), i);
            }
            Some("result") => asked.clear(),
            Some("command_lifecycle") if h.state.as_deref() == Some("started") => {
                let id = h.command_uuid.as_deref().unwrap_or("");
                if let Some((at, _)) = prompts.iter().rev().find(|(_, p)| *p == id) {
                    (started, current) = (Some(i), Some(*at));
                }
            }
            _ => {}
        }
    }
    keep.extend(init);
    keep.extend(ready);
    keep.extend(asked.into_values());
    // A Claude that never says what it starts: the last prompt is the one it answers.
    let current = current.or(prompts.last().map(|(i, _)| *i));
    if midway {
        keep.extend(current);
        keep.extend(started);
    }
    if let Some(started) = started {
        // `/model` and `/effort` may never say they started: not waiting.
        let waits = |i: usize| {
            i > started
                && !["\"/model", "\"/effort"]
                    .iter()
                    .any(|c| lines[i].contains(c))
        };
        keep.extend(prompts.iter().map(|(i, _)| *i).filter(|i| waits(*i)));
    }
    let keep: HashSet<usize> = keep.into_iter().collect();
    let mut keep: Vec<usize> = keep.into_iter().collect();
    keep.sort_unstable();
    keep
}

/// The end of a transcript (`chat::history_lines`), in about `room` characters. Cut only where a
/// message or a prompt starts, the prompt being answered kept.
pub fn history(lines: &[String], room: usize) -> Tail {
    let heads: Vec<Head> = lines.iter().map(|l| Head::of(l)).collect();
    let prompt = |i: usize| {
        heads[i].is("user") && heads[i].meta != Some(true) && !lines[i].contains("\"tool_result\"")
    };
    let message = |i: usize| {
        let m = heads[i]
            .message
            .as_ref()
            .filter(|_| heads[i].is("assistant"))?;
        m.id.as_deref()
    };
    let shown: Vec<usize> = (0..lines.len()).filter(|i| !heads[*i].aside()).collect();
    let (mut cost, mut cut) = (0, 0);
    for (n, &i) in shown.iter().enumerate().rev() {
        cost += lines[i].len().min(2 * RESULT_CHARS);
        // Each block of a message is a line of its own: never cut between two of them.
        let opens = message(i).is_some_and(|id| {
            let before = shown[..n].iter().rev().find_map(|j| message(*j));
            before != Some(id)
        });
        if cost >= room && (prompt(i) || opens) {
            cut = n;
            break;
        }
    }
    let answering = shown
        .get(cut)
        .filter(|i| !prompt(**i))
        .and_then(|_| shown[..cut].iter().rev().find(|i| prompt(**i)));
    Tail {
        lines: answering
            .into_iter()
            .chain(&shown[cut..])
            .filter_map(|i| lean(&lines[*i], false))
            .collect(),
        more: cut > 0,
        cost,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(v: &[Value]) -> Vec<String> {
        v.iter().map(Value::to_string).collect()
    }
    fn sent(id: &str, text: &str) -> Value {
        json!({ "type": "logit_sent", "message": { "type": "user", "uuid": id,
            "message": { "content": [{ "type": "text", "text": text }] } } })
    }
    fn started(id: &str) -> Value {
        json!({ "type": "command_lifecycle", "command_uuid": id, "state": "started" })
    }
    fn event(event: Value) -> Value {
        json!({ "type": "stream_event", "parent_tool_use_id": null, "event": event })
    }
    fn delta(text: &str) -> Value {
        event(json!({ "type": "content_block_delta", "index": 0,
            "delta": { "type": "text_delta", "text": text } }))
    }
    fn says(id: &str, words: &[&str]) -> Vec<Value> {
        let mut out = vec![
            event(json!({ "type": "message_start", "message": { "id": id } })),
            event(json!({ "type": "content_block_start", "index": 0,
                "content_block": { "type": "text", "text": "" } })),
        ];
        out.extend(words.iter().map(|w| delta(w)));
        out.push(event(json!({ "type": "content_block_stop", "index": 0 })));
        out
    }

    #[test]
    fn streamed_words_are_joined() {
        let tail = replay(&lines(&says("m1", &["Hel", "lo ", "you"])), 1_000_000);
        assert!(!tail.more);
        assert_eq!(tail.lines.len(), 4, "{:?}", tail.lines);
        let joined: Value = serde_json::from_str(&tail.lines[2]).unwrap();
        assert_eq!(joined["event"]["delta"]["text"], "Hello you");
    }

    #[test]
    fn a_long_replay_keeps_its_end_and_what_still_stands() {
        let ask = |id: &str| {
            json!({ "type": "control_request", "request_id": id,
            "request": { "subtype": "can_use_tool" } })
        };
        let answer = json!({ "type": "logit_sent", "message": { "type": "control_response",
            "response": { "request_id": "q1" } } });
        let mut all = vec![
            json!({ "type": "system", "subtype": "init", "session_id": "s" }),
            sent("old", "old prompt"),
            started("old"),
        ];
        all.extend(says("m0", &["old answer"]));
        all.extend([
            json!({ "type": "result" }),
            sent("now", "current"),
            started("now"),
        ]);
        all.extend([sent("next", "queued"), ask("q1"), answer, ask("q2")]);
        all.extend(says("m1", &[&"cut off ".repeat(200)]));
        all.extend(says("m2", &[&"the end ".repeat(200)]));
        let tail = replay(&lines(&all), 1_000);
        assert!(tail.more);
        let text = tail.lines.join("\n");
        for kept in [
            "\"init\"", "current", "queued", "\"q2\"", "the end", "\"m2\"",
        ] {
            assert!(text.contains(kept), "{kept} in {text}");
        }
        for gone in ["old prompt", "old answer", "\"q1\"", "cut off"] {
            assert!(!text.contains(gone), "{gone} in {text}");
        }
    }

    #[test]
    fn what_the_phone_never_draws_stays_on_the_mac() {
        for line in [
            json!({ "type": "assistant", "parent_tool_use_id": "t1", "message": {} }),
            json!({ "type": "user", "logitAgent": "t1" }),
            json!({ "type": "control_response", "response": { "request_id": "usage-1" } }),
        ] {
            assert_eq!(lean(&line.to_string(), true), None, "{line}");
        }
        let long = json!({ "type": "user", "tool_use_result": "raw", "message": { "content": [
            { "type": "tool_result", "tool_use_id": "t", "logitMore": 5,
              "content": "x".repeat(RESULT_CHARS + 10) }] } });
        let v: Value = serde_json::from_str(&lean(&long.to_string(), true).unwrap()).unwrap();
        let part = &v["message"]["content"][0];
        assert_eq!(part["content"].as_str().unwrap().len(), RESULT_CHARS);
        assert_eq!(part["logitMore"], 15);
        assert!(v.get("tool_use_result").is_none());
        assert_eq!(lean("not json", true).as_deref(), Some("not json"));
    }

    #[test]
    fn a_long_transcript_is_cut_where_a_message_starts() {
        let user = |id: &str, text: &str| json!({ "type": "user", "uuid": id, "message": { "content": text } });
        let block = |id: &str, text: &str| {
            json!({ "type": "assistant", "message": { "id": id,
            "content": [{ "type": "text", "text": text }] } })
        };
        let all = lines(&[
            user("u0", "first"),
            block("m0", "gone"),
            user("u1", "the prompt"),
            block("m1", "gone too"),
            block("m2", "one"),
            block("m2", &"two".repeat(100)),
        ]);
        let tail = history(&all, 300);
        assert!(tail.more);
        assert_eq!(tail.lines.len(), 3, "{:?}", tail.lines);
        assert!(tail.lines[0].contains("the prompt"));
        assert!(tail.lines[1].contains("\"one\""));
        let whole = history(&all, 1_000_000);
        assert_eq!((whole.more, whole.lines.len()), (false, 6));
        assert_eq!(history(&[], 10), Tail::default());
    }
}
