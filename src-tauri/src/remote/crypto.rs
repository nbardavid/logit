//! Encrypted session shared by the host and the phone (`src/mobile/crypto.ts` is the twin).
//! One key per direction; a frame is an 8-byte big-endian counter, then ciphertext and tag.
//! The nonce is 4 zero bytes followed by that counter.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use hkdf::Hkdf;
use sha2::Sha256;

const INFO: &[u8] = b"logit-mobile v1";

pub struct Keys {
    pub to_host: [u8; 32],
    pub to_phone: [u8; 32],
}

/// HKDF-SHA256: salt is the room, input is the three DH secrets in order, 64 bytes split in two.
pub fn derive(room: &[u8], es_sh: &[u8], ss_sh: &[u8], es_eh: &[u8]) -> Keys {
    let ikm = [es_sh, ss_sh, es_eh].concat();
    let mut okm = [0u8; 64];
    Hkdf::<Sha256>::new(Some(room), &ikm)
        .expand(INFO, &mut okm)
        .expect("64 bytes is a valid HKDF length");
    let mut keys = Keys {
        to_host: [0; 32],
        to_phone: [0; 32],
    };
    keys.to_host.copy_from_slice(&okm[..32]);
    keys.to_phone.copy_from_slice(&okm[32..]);
    keys
}

fn nonce(counter: u64) -> Nonce<<Aes256Gcm as aes_gcm::AeadCore>::NonceSize> {
    let mut n = [0u8; 12];
    n[4..].copy_from_slice(&counter.to_be_bytes());
    n.into()
}

pub struct Sealer {
    key: [u8; 32],
    counter: u64,
}

impl Sealer {
    pub fn new(key: [u8; 32]) -> Self {
        Self { key, counter: 0 }
    }

    pub fn seal(&mut self, plain: &[u8]) -> Vec<u8> {
        let counter = self.counter;
        self.counter += 1;
        let ct = Aes256Gcm::new(&self.key.into())
            .encrypt(&nonce(counter), plain)
            .expect("AES-GCM encryption does not fail");
        let mut frame = counter.to_be_bytes().to_vec();
        frame.extend(ct);
        frame
    }
}

pub struct Opener {
    key: [u8; 32],
    last: Option<u64>,
}

impl Opener {
    pub fn new(key: [u8; 32]) -> Self {
        Self { key, last: None }
    }

    /// The first frame may carry any counter; after that only the next one is accepted: the
    /// transport is ordered, so a gap is a frame the relay dropped.
    pub fn open(&mut self, frame: &[u8]) -> Result<Vec<u8>, String> {
        if frame.len() < 8 + 16 {
            return Err("frame too short".into());
        }
        let counter = u64::from_be_bytes(frame[..8].try_into().unwrap());
        if self
            .last
            .is_some_and(|last| Some(counter) != last.checked_add(1))
        {
            return Err("out of order frame".into());
        }
        let plain = Aes256Gcm::new(&self.key.into())
            .decrypt(&nonce(counter), &frame[8..])
            .map_err(|_| "bad frame".to_string())?;
        self.last = Some(counter);
        Ok(plain)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys() -> Keys {
        derive(b"room", b"a", b"b", b"c")
    }

    #[test]
    fn round_trip() {
        let k = keys();
        let mut s = Sealer::new(k.to_host);
        let mut o = Opener::new(k.to_host);
        let frame = s.seal(b"hello");
        assert_eq!(o.open(&frame).unwrap(), b"hello");
    }

    #[test]
    fn replay_is_refused() {
        let k = keys();
        let mut s = Sealer::new(k.to_host);
        let mut o = Opener::new(k.to_host);
        let f0 = s.seal(b"a");
        let f1 = s.seal(b"b");
        o.open(&f1).unwrap();
        assert!(o.open(&f1).is_err());
        assert!(o.open(&f0).is_err());
    }

    #[test]
    fn a_dropped_frame_is_refused() {
        let k = keys();
        let mut s = Sealer::new(k.to_host);
        let mut o = Opener::new(k.to_host);
        let (f0, _f1, f2) = (s.seal(b"a"), s.seal(b"b"), s.seal(b"c"));
        o.open(&f0).unwrap();
        assert!(
            o.open(&f2).is_err(),
            "a gap means the relay dropped a frame"
        );
    }

    #[test]
    fn tamper_is_refused() {
        let k = keys();
        let mut s = Sealer::new(k.to_host);
        let mut o = Opener::new(k.to_host);
        let mut frame = s.seal(b"hello");
        let last = frame.len() - 1;
        frame[last] ^= 1;
        assert!(o.open(&frame).is_err());
    }

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    fn scalar(n: u8) -> p256::SecretKey {
        let mut b = [0u8; 32];
        b[31] = n;
        p256::SecretKey::from_slice(&b).unwrap()
    }

    fn dh(a: &p256::SecretKey, b: &p256::SecretKey) -> Vec<u8> {
        p256::ecdh::diffie_hellman(a.to_nonzero_scalar(), b.public_key().as_affine())
            .raw_secret_bytes()
            .to_vec()
    }

    #[test]
    fn writes_vectors() {
        if std::env::var("LOGIT_WRITE_VECTORS").as_deref() != Ok("1") {
            return;
        }
        // Fixed scalars: host static, host ephemeral, phone static, phone ephemeral.
        let (hs, he, ps, pe) = (scalar(1), scalar(2), scalar(3), scalar(4));
        let room = [7u8; 16];
        let (es_sh, ss_sh, es_eh) = (dh(&pe, &hs), dh(&ps, &hs), dh(&pe, &he));
        let k = derive(&room, &es_sh, &ss_sh, &es_eh);
        let mut sealer = Sealer::new(k.to_host);
        sealer.counter = 5;
        let frame = sealer.seal(b"logit vector");
        let json = serde_json::json!({
            "room": hex(&room),
            "esSh": hex(&es_sh), "ssSh": hex(&ss_sh), "esEh": hex(&es_eh),
            "toHost": hex(&k.to_host), "toPhone": hex(&k.to_phone),
            "counter": 5, "plain": hex(b"logit vector"), "frame": hex(&frame),
        });
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/mobile/crypto-vectors.json"
        );
        std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
        std::fs::write(path, serde_json::to_string_pretty(&json).unwrap() + "\n").unwrap();
    }
}
