use super::*;
use crate::remote::crypto::{derive, Keys};
use crate::remote::phone::{dh, host_keys, point};
use p256::PublicKey;
use std::net::TcpListener;
use tungstenite::protocol::frame::coding::CloseCode;

use crate::remote::{test_home, TEST_ENV};

fn scalar(n: u8) -> SecretKey {
    let mut b = [0u8; 32];
    b[31] = n;
    SecretKey::from_slice(&b).unwrap()
}

fn b64_point(k: &SecretKey) -> String {
    STANDARD.encode(k.public_key().to_sec1_bytes())
}

/// The phone's side of the keys, as `src/mobile` computes them.
fn phone_keys(
    phone: &SecretKey,
    eph: &SecretKey,
    host: &PublicKey,
    host_eph: &PublicKey,
    room: &str,
) -> Keys {
    derive(
        room.as_bytes(),
        &dh(eph, host),
        &dh(phone, host),
        &dh(eph, host_eph),
    )
}

#[test]
fn phone_and_host_derive_the_same_keys() {
    let (host, host_eph, phone, phone_eph) = (scalar(1), scalar(2), scalar(3), scalar(4));
    let h = host_keys(
        &host,
        &host_eph,
        &phone.public_key(),
        &phone_eph.public_key(),
        "room",
    );
    let p = phone_keys(
        &phone,
        &phone_eph,
        &host.public_key(),
        &host_eph.public_key(),
        "room",
    );
    assert_eq!(h.to_host, p.to_host);
    assert_eq!(h.to_phone, p.to_phone);
    assert_ne!(h.to_host, h.to_phone);
    let mut sealed = Sealer::new(p.to_host);
    assert_eq!(
        Opener::new(h.to_host).open(&sealed.seal(b"hi")).unwrap(),
        b"hi"
    );
}

#[test]
fn relay_urls() {
    assert_eq!(
        ws_url("https://r.example.com", "ROOM").unwrap(),
        (
            "wss://r.example.com/r/ROOM?role=host".into(),
            "r.example.com".into(),
            443
        )
    );
    assert_eq!(
        ws_url("https://r.example.com:8443", "R").unwrap(),
        (
            "wss://r.example.com:8443/r/R?role=host".into(),
            "r.example.com".into(),
            8443
        )
    );
    assert_eq!(
        ws_url("http://127.0.0.1:8787", "R").unwrap(),
        (
            "ws://127.0.0.1:8787/r/R?role=host".into(),
            "127.0.0.1".into(),
            8787
        )
    );
    assert!(ws_url("http://r.example.com", "R").is_err());
}

#[test]
fn proof_matches_the_relay() {
    // relay/rooms.ts: HMAC-SHA256(key = sha256(secret), msg = the nonce's hex string).
    let v = auth_message("secret", "00ff", false);
    assert_eq!(
        v["secretHash"],
        "2bb80d537b1da3e38bd30361aa855686bde0eacd7162fef6a25fe97bf527a25b"
    );
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(&Sha256::digest(b"secret")).unwrap();
    mac.update(b"00ff");
    assert_eq!(v["proof"], hex(&mac.finalize().into_bytes()));
}

#[test]
fn a_registered_room_gets_the_proof_only() {
    let v = auth_message("secret", "00ff", true);
    assert!(v.get("secretHash").is_none(), "{v}");
    assert_eq!(v["proof"], auth_message("secret", "00ff", false)["proof"]);
}

#[test]
fn a_dropped_line_forgets_what_phones_viewed() {
    let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
    test_home("viewing");
    let m = devices::load().unwrap();
    let (link, _rx) = Link::new(Path::new("/nonexistent/h.sock"), &m).unwrap();
    push::set_viewing("gone-conn", Some("w-dropped".into()));
    assert!(push::viewing().contains(&"w-dropped".to_string()));
    drop(link);
    assert!(!push::viewing().contains(&"w-dropped".to_string()));
}

#[test]
fn long_calls_are_joined() {
    let mut parts = String::new();
    let call = json!({ "id": 5, "cmd": "chat_send", "args": { "line": "é".repeat(10) } });
    let text = call.to_string();
    let (a, b) = text.split_at(text.find("line").unwrap());
    assert_eq!(
        assemble(&mut parts, json!({ "id": 5, "part": a })),
        Ok(None)
    );
    assert_eq!(
        assemble(&mut parts, json!({ "id": 5, "part": b })),
        Ok(None)
    );
    assert_eq!(
        assemble(&mut parts, json!({ "id": 5, "parts": 2 })),
        Ok(Some(call))
    );
    assert!(parts.is_empty());
    let side = json!({ "viewing": "w" });
    assert_eq!(assemble(&mut parts, side.clone()), Ok(Some(side)));
    let huge = "x".repeat(MAX_CALL + 1);
    assert_eq!(
        assemble(&mut parts, json!({ "id": 6, "part": huge })),
        Err(json!(6))
    );
}

/// The relay and a phone behind it, in the test.
struct Relay {
    ws: WebSocket<TcpStream>,
    room: String,
}

/// A phone past its hello on connection `conn`.
struct Phone {
    conn: String,
    sealer: Sealer,
    opener: Opener,
}

impl Relay {
    /// Starts `session` against a relay on 127.0.0.1 and lets it in.
    fn start(m: &Mobile, sock: &Path) -> (Self, std::thread::JoinHandle<(bool, String)>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        devices::update(|f| {
            f.relay = Some(format!("http://127.0.0.1:{port}"));
            Ok(())
        })
        .unwrap();
        let m = Arc::new(Mobile {
            relay: Some(format!("http://127.0.0.1:{port}")),
            ..m.clone()
        });
        let sock = sock.to_path_buf();
        let host = std::thread::spawn(move || session(&sock, &m));
        let (tcp, _) = listener.accept().unwrap();
        tcp.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut path = String::new();
        let ws =
            tungstenite::accept_hdr(tcp, |req: &tungstenite::handshake::server::Request, res| {
                path = req.uri().to_string();
                Ok(res)
            })
            .unwrap();
        let mut relay = Self {
            ws,
            room: String::new(),
        };
        let room = path
            .strip_prefix("/r/")
            .and_then(|p| p.strip_suffix("?role=host"))
            .unwrap()
            .to_string();
        relay.room = room;
        relay.send(json!({ "t": "challenge", "nonce": "ab".repeat(32) }));
        let auth = relay.recv();
        assert_eq!(auth["t"], "auth");
        (relay, host)
    }

    fn send(&mut self, v: Value) {
        self.ws.send(Message::text(v.to_string())).unwrap();
    }

    fn recv(&mut self) -> Value {
        loop {
            match self.ws.read().unwrap() {
                Message::Text(t) => return serde_json::from_str(t.as_str()).unwrap(),
                Message::Close(_) => panic!("closed"),
                _ => {}
            }
        }
    }

    /// The next message on `conn` that is not the host's list.
    fn recv_on(&mut self, phone: &mut Phone) -> Value {
        loop {
            let v = self.recv();
            assert_eq!(v["conn"], phone.conn.as_str());
            if v["t"] == "close" {
                return v;
            }
            let frame = STANDARD.decode(v["d"].as_str().unwrap()).unwrap();
            let msg: Value = serde_json::from_slice(&phone.opener.open(&frame).unwrap()).unwrap();
            if msg["event"] != "host_list" {
                return msg;
            }
        }
    }

    fn sealed(&mut self, phone: &mut Phone, v: Value) {
        let d = STANDARD.encode(phone.sealer.seal(v.to_string().as_bytes()));
        self.send(json!({ "conn": phone.conn, "d": d }));
    }

    /// Opens connection `conn` for a phone with static key `key` and does its hello.
    fn phone(&mut self, conn: &str, key: &SecretKey, host: &PublicKey) -> Phone {
        self.send(json!({ "t": "open", "conn": conn }));
        let eph = devices::new_key();
        let hello = json!({ "hello": { "phone": b64_point(key), "eph": b64_point(&eph) } });
        self.send(json!({ "conn": conn, "d": STANDARD.encode(hello.to_string()) }));
        let v = self.recv();
        assert_eq!(v["conn"], conn);
        let reply: Value =
            serde_json::from_slice(&STANDARD.decode(v["d"].as_str().unwrap()).unwrap()).unwrap();
        let (host_eph, _) = point(reply["hello"]["eph"].as_str().unwrap()).unwrap();
        let keys = phone_keys(key, &eph, host, &host_eph, &self.room);
        Phone {
            conn: conn.into(),
            sealer: Sealer::new(keys.to_host),
            opener: Opener::new(keys.to_phone),
        }
    }
}

fn host_public(m: &Mobile) -> PublicKey {
    host_key(m).unwrap().public_key()
}

#[test]
fn handshake_pairs_with_a_token() {
    let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
    test_home("pairs");
    let m = devices::update(|m| {
        m.tokens.push(devices::Token {
            value: "tok".into(),
            expires_at: now_ms() + 60_000,
        });
        Ok(m.clone())
    })
    .unwrap();
    let (mut relay, host) = Relay::start(&m, Path::new("/nonexistent/h.sock"));
    relay.send(json!({ "t": "ready" }));

    let key = devices::new_key();
    let mut phone = relay.phone("c1", &key, &host_public(&m));
    relay.sealed(
        &mut phone,
        json!({ "pair": { "token": "tok", "name": "  My\u{7} iPhone " } }),
    );
    let paired = relay.recv_on(&mut phone);
    let id = paired["paired"]["id"].as_str().unwrap().to_string();
    let stored = devices::load().unwrap();
    assert!(stored.tokens.is_empty(), "the token is spent");
    let d = &stored.devices[0];
    assert_eq!((d.id.as_str(), d.name.as_str()), (id.as_str(), "My iPhone"));
    assert_eq!(d.public_key, b64_point(&key));

    relay.sealed(
        &mut phone,
        json!({ "id": 1, "cmd": "term_open", "args": {} }),
    );
    assert_eq!(
        relay.recv_on(&mut phone),
        json!({ "id": 1, "err": calls::REFUSED })
    );

    // A stranger, and a spent token, are turned away.
    let mut stranger = relay.phone("c2", &devices::new_key(), &host_public(&m));
    relay.sealed(
        &mut stranger,
        json!({ "pair": { "token": "tok", "name": "x" } }),
    );
    assert_eq!(relay.recv_on(&mut stranger), json!({ "event": "unpaired" }));
    assert_eq!(relay.recv_on(&mut stranger)["t"], "close");
    assert_eq!(devices::load().unwrap().devices.len(), 1);

    relay.ws.close(None).unwrap();
    let _ = relay.ws.flush();
    let (ready, _) = host.join().unwrap();
    assert!(ready);
}

#[test]
fn removed_device_is_refused() {
    let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
    test_home("removed");
    let key = devices::new_key();
    let m = devices::update(|m| {
        for (id, public_key) in [("me", b64_point(&key)), ("other", "x".into())] {
            m.devices.push(devices::Device {
                id: id.into(),
                public_key,
                ..Default::default()
            });
        }
        Ok(m.clone())
    })
    .unwrap();
    let (mut relay, host) = Relay::start(&m, Path::new("/nonexistent/h.sock"));
    relay.send(json!({ "t": "ready" }));
    let mut phone = relay.phone("c1", &key, &host_public(&m));
    relay.sealed(
        &mut phone,
        json!({ "id": 1, "cmd": "report_list", "args": {} }),
    );
    assert_eq!(relay.recv_on(&mut phone), json!({ "id": 1, "ok": [] }));

    devices::mobile_remove("me".into()).unwrap();
    relay.sealed(
        &mut phone,
        json!({ "id": 2, "cmd": "report_list", "args": {} }),
    );
    assert_eq!(relay.recv_on(&mut phone), json!({ "event": "unpaired" }));
    assert_eq!(relay.recv_on(&mut phone)["t"], "close");

    relay.ws.close(None).unwrap();
    let _ = relay.ws.flush();
    host.join().unwrap();
}

/// The only phone removed: it hears `unpaired` before anything else, without sending a
/// frame, and the line stays up for it.
#[test]
fn the_only_phone_removed_is_refused() {
    let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
    test_home("removed-only");
    let key = devices::new_key();
    let m = devices::update(|m| {
        m.devices.push(devices::Device {
            id: "me".into(),
            public_key: b64_point(&key),
            ..Default::default()
        });
        Ok(m.clone())
    })
    .unwrap();
    let (mut relay, host) = Relay::start(&m, Path::new("/nonexistent/h.sock"));
    relay.send(json!({ "t": "ready" }));
    let mut phone = relay.phone("c1", &key, &host_public(&m));
    relay.sealed(
        &mut phone,
        json!({ "id": 1, "cmd": "report_list", "args": {} }),
    );
    assert_eq!(relay.recv_on(&mut phone), json!({ "id": 1, "ok": [] }));

    devices::mobile_remove("me".into()).unwrap();
    assert!(!crate::remote::paired(), "the host may exit");
    assert_eq!(relay.recv_on(&mut phone), json!({ "event": "unpaired" }));
    assert_eq!(relay.recv_on(&mut phone)["t"], "close");
    assert!(!host.is_finished(), "the line stays up");

    relay.ws.close(None).unwrap();
    let _ = relay.ws.flush();
    host.join().unwrap();
}

/// A call too long for one relay frame, in parts as `transport.ts` sends it.
#[test]
fn a_call_in_parts_is_answered() {
    let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
    test_home("parts");
    let key = devices::new_key();
    let m = devices::update(|m| {
        m.devices.push(devices::Device {
            id: "me".into(),
            public_key: b64_point(&key),
            ..Default::default()
        });
        Ok(m.clone())
    })
    .unwrap();
    let (mut relay, host) = Relay::start(&m, Path::new("/nonexistent/h.sock"));
    relay.send(json!({ "t": "ready" }));
    let mut phone = relay.phone("c1", &key, &host_public(&m));
    let call = json!({ "id": 7, "cmd": "report_list", "args": { "pad": "x".repeat(900_000) } })
        .to_string();
    let (a, b) = call.split_at(450_000);
    relay.sealed(&mut phone, json!({ "id": 7, "part": a }));
    relay.sealed(&mut phone, json!({ "id": 7, "part": b }));
    relay.sealed(&mut phone, json!({ "id": 7, "parts": 2 }));
    assert_eq!(relay.recv_on(&mut phone), json!({ "id": 7, "ok": [] }));

    relay.ws.close(None).unwrap();
    let _ = relay.ws.flush();
    host.join().unwrap();
}

#[test]
fn a_wrong_room_key_is_reported() {
    let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
    test_home("wrongkey");
    let m = devices::load().unwrap();
    let (mut relay, host) = Relay::start(&m, Path::new("/nonexistent/h.sock"));
    relay
        .ws
        .close(Some(CloseFrame {
            code: CloseCode::from(4401),
            reason: "unauthorized".into(),
        }))
        .unwrap();
    let _ = relay.ws.flush();
    let (ready, why) = host.join().unwrap();
    assert!(!ready);
    assert_eq!(why, "the relay refused this Mac's room key");
}

#[test]
fn the_catalog_and_the_pages_written_show_as_a_change() {
    let _g = TEST_ENV.lock().unwrap_or_else(|e| e.into_inner());
    test_home("saved");
    let data = crate::store::data_dir();
    let write = |file: &str, text: &str| {
        // Two writes in one clock tick would date the same.
        std::thread::sleep(Duration::from_millis(15));
        crate::store::write_atomic(&data.join(file), text).unwrap();
        saved_at(&data)
    };
    let first = write("catalog.json", "{}");
    assert_eq!(first, saved_at(&data), "nothing written, nothing said");
    let page = write("reports/w/report.json", "{}");
    assert_ne!(first, page);
    let again = write("reports/w/report.json", "{ }");
    assert_ne!(page, again, "a page replaced");
    assert_ne!(again, write("catalog.json", "{ }"), "the catalog replaced");
}
