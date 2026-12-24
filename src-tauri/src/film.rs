//! A page filmed while an agent works in it, as a clip that carries its own notes: Chrome sends
//! its picture as it changes (`chrome.rs`), each step says its sentence as it starts (`drive.rs`),
//! and the time nobody wants to watch (a load, the agent thinking between two calls) is cut as
//! it is filmed, so the notes' times are the clip's own. Encoded by macOS (AVFoundation).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::time::{Duration, Instant};

use crate::blocks::{ClipNote, MAX_NOTES};

/// Nothing changes on screen for longer: the rest is cut. What a note says is read on the
/// picture it holds, in the player.
const STILL: f64 = 0.8;
/// What the agent's own silence between two calls leaves in the film.
const BETWEEN: f64 = 0.6;
/// A page on its way, or something waited for: enough to see that it loads.
const LOADING: f64 = 1.0;
const ACTION: f64 = 3.0;
/// A step with a sentence is there to be seen, a long change included.
const TOLD: f64 = 10.0;
/// The last picture stays a moment.
const TAIL: f64 = 1.0;
/// Between two pictures: 25 a second.
const GAP: f64 = 0.04;
/// Two notes never share their time.
const APART: f64 = 0.2;
/// Past it, nothing more is filmed.
pub const LONGEST: f64 = 120.0;
/// A film nobody stopped is dropped.
const FORGOTTEN: Duration = Duration::from_secs(5 * 60);
/// The longest side of the picture, in pixels.
const SIDE: f64 = 1600.0;
/// The longest film stays under a clip's limit.
const BITS_A_SECOND: i64 = 500_000;

/// How long the film runs during a step, at most.
pub fn budget(kind: &str, told: bool, for_words: bool) -> f64 {
    match kind {
        _ if told => TOLD,
        "read" | "logs" | "screenshot" => BETWEEN,
        "open" | "reload" | "back" => LOADING,
        "wait" if for_words => LOADING,
        _ => ACTION,
    }
}

/// How large Chrome draws a page of this size for the film.
pub fn scaled((width, height): (f64, f64), density: f64) -> (f64, f64) {
    let scale = (SIDE / width.max(height).max(1.0)).min(density);
    ((width * scale).round(), (height * scale).round())
}

/// The film's own time, from the real one: stillness and dead time are not in it.
#[derive(Debug)]
struct Clock {
    out: f64,
    last: Instant,
    left: f64,
}

impl Clock {
    fn new(now: Instant) -> Clock {
        Clock {
            out: 0.0,
            last: now,
            left: BETWEEN,
        }
    }

    /// Something happens now: the film's time of it.
    fn at(&mut self, now: Instant) -> f64 {
        let gap = now.saturating_duration_since(self.last).as_secs_f64();
        let kept = gap.min(STILL).min(self.left);
        self.last = now.max(self.last);
        self.left -= kept;
        self.out = (self.out + kept).min(LONGEST);
        self.out
    }

    fn full(&self) -> bool {
        self.out >= LONGEST
    }
}

/// Which pictures are written, and when: 25 a second at most, never losing the last one.
struct Reel<P> {
    written: Option<f64>,
    waiting: Option<P>,
}

impl<P> Reel<P> {
    fn new() -> Reel<P> {
        Reel {
            written: None,
            waiting: None,
        }
    }

    /// The pictures to write now that `picture` is on screen at `at`.
    fn take(&mut self, at: f64, picture: P) -> Vec<(f64, P)> {
        let Some(last) = self.written else {
            self.written = Some(0.0);
            return vec![(0.0, picture)];
        };
        let mut out = vec![];
        // What stood on screen since, when there is room for it before this one.
        if let Some(before) = self.waiting.take().filter(|_| at >= last + 2.0 * GAP) {
            out.push((last + GAP, before));
        }
        if at >= last + GAP {
            self.written = Some(at);
            out.push((at, picture));
        } else {
            self.waiting = Some(picture);
        }
        out
    }

    fn rest(&mut self) -> Option<(f64, P)> {
        let last = self.written?;
        self.waiting.take().map(|p| (last + GAP, p))
    }
}

/// The notes as they come up.
#[derive(Default)]
struct Notes {
    all: Vec<ClipNote>,
    /// Said past the last one a clip holds.
    lost: usize,
}

impl Notes {
    /// `text` from `at` on; the time it really gets.
    fn say(&mut self, at: f64, text: String) -> f64 {
        if self.all.len() >= MAX_NOTES {
            self.lost += 1;
            return at;
        }
        let at = self.all.last().map_or(at, |last| at.max(last.at + APART));
        let at = (at * 100.0).round() / 100.0;
        self.all.push(ClipNote { at, text });
        at
    }
}

enum Said {
    Picture(Instant, Vec<u8>, Box<dyn FnOnce() + Send>),
    /// A step starts: how long it may last in the film, and its sentence.
    Step(Instant, f64, Option<String>),
    /// The step that just spoke failed: what it said did not happen.
    Unsaid,
    Stop(Instant, Sender<Result<Filmed, String>>),
}

/// A film ready to show.
#[derive(Debug)]
pub struct Filmed {
    pub file: PathBuf,
    pub seconds: f64,
    pub notes: Vec<ClipNote>,
    /// Notes past what a clip holds.
    pub lost: usize,
    /// It reached its longest: what came after is not in it.
    pub cut: bool,
}

/// A film under way: dropped, it ends and leaves nothing.
pub struct Film {
    said: Sender<Said>,
    rolls: AtomicBool,
}

impl Film {
    /// Films into `file`; `over` runs once it ends, however it does.
    pub fn start(file: PathBuf, over: impl FnOnce() + Send + 'static) -> Film {
        let (said, heard) = mpsc::channel();
        std::thread::spawn(move || {
            roll(&file, &heard);
            over();
        });
        Film {
            said,
            rolls: AtomicBool::new(false),
        }
    }

    /// A picture of the page (a JPEG), now; `seen` asks for the next one.
    pub fn picture(&self, jpeg: Vec<u8>, seen: impl FnOnce() + Send + 'static) {
        self.rolls.store(true, Ordering::SeqCst);
        let _ = self
            .said
            .send(Said::Picture(Instant::now(), jpeg, Box::new(seen)));
    }

    /// Its first picture came.
    pub fn rolls(&self) -> bool {
        self.rolls.load(Ordering::SeqCst)
    }

    pub fn step(&self, budget: f64, note: Option<String>) {
        let _ = self.said.send(Said::Step(Instant::now(), budget, note));
    }

    /// The agent's turn is over: until its next step, little of what happens is kept.
    pub fn rest(&self) {
        self.step(BETWEEN, None);
    }

    pub fn unsaid(&self) {
        let _ = self.said.send(Said::Unsaid);
    }

    /// Ends it, its file written.
    pub fn stop(&self) -> Result<Filmed, String> {
        let (tx, rx) = mpsc::channel();
        let _ = self.said.send(Said::Stop(Instant::now(), tx));
        rx.recv_timeout(Duration::from_secs(20))
            .unwrap_or_else(|_| Err("the film was lost: film it again".into()))
    }
}

/// The film's own thread, to its end.
fn roll(file: &Path, heard: &Receiver<Said>) {
    let mut writer: Option<encoder::Writer> = None;
    let mut clock: Option<Clock> = None;
    let mut reel = Reel::new();
    let mut notes = Notes::default();
    // What a step said before the first picture came.
    let mut early: Option<(f64, Option<String>)> = None;
    let mut spoke = false;
    let mut broken: Option<String> = None;
    let write = |writer: &mut Option<encoder::Writer>, at: f64, jpeg: &[u8]| {
        if writer.is_none() {
            *writer = Some(encoder::Writer::new(file, jpeg, BITS_A_SECOND)?);
        }
        writer
            .as_mut()
            .map_or(Ok(()), |w| w.write(at, jpeg))
            .map_err(|e: String| format!("the film could not be written: {e}"))
    };
    while let Ok(said) = heard.recv_timeout(FORGOTTEN) {
        match said {
            Said::Picture(now, jpeg, seen) => {
                let clock = clock.get_or_insert_with(|| {
                    let mut clock = Clock::new(now);
                    if let Some((budget, note)) = early.take() {
                        clock.left = budget;
                        if let Some(note) = note {
                            notes.say(0.0, note);
                        }
                    }
                    clock
                });
                if !clock.full() && broken.is_none() {
                    let at = clock.at(now);
                    for (at, jpeg) in reel.take(at, jpeg) {
                        if let Err(e) = write(&mut writer, at, &jpeg) {
                            broken = Some(e);
                            break;
                        }
                    }
                }
                seen();
            }
            Said::Step(now, budget, note) => {
                spoke = note.is_some();
                match &mut clock {
                    None => early = Some((budget, note)),
                    Some(clock) => {
                        let at = clock.at(now);
                        clock.left = budget;
                        if let Some(note) = note.filter(|_| !clock.full()) {
                            clock.out = notes.say(at, note).max(at);
                        }
                    }
                }
            }
            Said::Unsaid => {
                if std::mem::take(&mut spoke) {
                    notes.all.pop();
                }
            }
            Said::Stop(now, answer) => {
                let filmed = (|| {
                    if let Some(e) = broken {
                        return Err(e);
                    }
                    let mut clock = clock.ok_or("the page sent no picture: film it again")?;
                    let cut = clock.full();
                    clock.at(now);
                    if let Some((at, jpeg)) = reel.rest() {
                        write(&mut writer, at, &jpeg)?;
                    }
                    let seconds = clock.out + TAIL;
                    writer
                        .take()
                        .ok_or("nothing was filmed")?
                        .finish(seconds)
                        .map_err(|e| format!("the film could not be written: {e}"))?;
                    Ok(Filmed {
                        cut,
                        file: file.to_path_buf(),
                        lost: notes.lost,
                        notes: notes.all,
                        seconds,
                    })
                })();
                if filmed.is_err() {
                    let _ = std::fs::remove_file(file);
                }
                let _ = answer.send(filmed);
                return;
            }
        }
    }
    drop(writer);
    let _ = std::fs::remove_file(file);
}

/// How long a clip lasts, in seconds, as its own header says; None when it does not.
pub fn length(file: &Path) -> Option<f64> {
    let bytes = std::fs::read(file).ok()?;
    let seconds = if bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        webm(&bytes)
    } else {
        mp4(&bytes)
    }?;
    (seconds.is_finite() && seconds > 0.0).then_some(seconds)
}

fn number(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0, |n, b| (n << 8) | u64::from(*b))
}

/// The inside of the first `name` box of an mp4 or a mov.
fn boxed<'a>(mut bytes: &'a [u8], name: &[u8]) -> Option<&'a [u8]> {
    while bytes.len() >= 8 {
        let (size, head) = match number(&bytes[..4]) {
            0 => (bytes.len(), 8),
            1 => (usize::try_from(number(bytes.get(8..16)?)).ok()?, 16),
            n => (usize::try_from(n).ok()?, 8),
        };
        let inside = bytes.get(head..size.min(bytes.len()))?;
        if &bytes[4..8] == name {
            return Some(inside);
        }
        bytes = bytes.get(size..)?;
    }
    None
}

#[allow(clippy::cast_precision_loss)]
fn mp4(bytes: &[u8]) -> Option<f64> {
    let head = boxed(boxed(bytes, b"moov")?, b"mvhd")?;
    let (scale, lasts) = match head.first()? {
        1 => (head.get(20..24)?, head.get(24..32)?),
        _ => (head.get(12..16)?, head.get(16..20)?),
    };
    Some(number(lasts) as f64 / number(scale) as f64)
}

/// A webm says it near its start, when it does: one recorded live has no length.
#[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
fn webm(bytes: &[u8]) -> Option<f64> {
    let head = &bytes[..bytes.len().min(1 << 14)];
    let after = |id: &[u8]| {
        let at = head.windows(id.len()).position(|w| w == id)? + id.len();
        let size = usize::from(head.get(at)? & 0x7f);
        head.get(at + 1..at + 1 + size)
    };
    let nanos = after(&[0x2a, 0xd7, 0xb1]).map_or(1_000_000, number);
    let lasts = after(&[0x44, 0x89])?;
    let lasts = match lasts.len() {
        4 => f64::from(f32::from_bits(number(lasts) as u32)),
        8 => f64::from_bits(number(lasts)),
        _ => return None,
    };
    Some(lasts * nanos as f64 / 1e9)
}

/// H.264 in an mp4, by AVFoundation: each picture at its own time.
#[cfg(target_os = "macos")]
mod encoder {
    use std::ffi::c_void;
    use std::path::Path;
    use std::ptr::{null, null_mut};
    use std::sync::mpsc;
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::encode::{Encode, Encoding, RefEncode};
    use objc2::rc::{autoreleasepool, Allocated, Retained};
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};

    const TICKS: i32 = 600;
    const BGRA: u32 = u32::from_be_bytes(*b"BGRA");
    /// Premultiplied first, little endian: BGRA in memory.
    const BITMAP: u32 = 2 | (2 << 12);

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Time {
        value: i64,
        scale: i32,
        flags: u32,
        epoch: i64,
    }
    // SAFETY: laid out as `CMTime`.
    unsafe impl Encode for Time {
        const ENCODING: Encoding = Encoding::Struct(
            "?",
            &[i64::ENCODING, i32::ENCODING, u32::ENCODING, i64::ENCODING],
        );
    }

    #[allow(clippy::cast_possible_truncation)]
    fn time(seconds: f64) -> Time {
        Time {
            epoch: 0,
            flags: 1,
            scale: TICKS,
            value: (seconds * f64::from(TICKS)).round() as i64,
        }
    }

    #[repr(C)]
    struct Pixels {
        _own: [u8; 0],
    }
    // SAFETY: only ever behind the pointer Core Video gives, `CVPixelBufferRef`.
    unsafe impl RefEncode for Pixels {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("__CVBuffer", &[]));
    }

    #[repr(C)]
    struct Rect {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    }

    #[link(name = "AVFoundation", kind = "framework")]
    extern "C" {
        static AVFileTypeMPEG4: *mut AnyObject;
        static AVMediaTypeVideo: *mut AnyObject;
        static AVVideoCodecKey: *mut AnyObject;
        static AVVideoCodecTypeH264: *mut AnyObject;
        static AVVideoWidthKey: *mut AnyObject;
        static AVVideoHeightKey: *mut AnyObject;
        static AVVideoCompressionPropertiesKey: *mut AnyObject;
        static AVVideoAverageBitRateKey: *mut AnyObject;
        static AVVideoMaxKeyFrameIntervalDurationKey: *mut AnyObject;
        static AVVideoProfileLevelKey: *mut AnyObject;
        static AVVideoProfileLevelH264HighAutoLevel: *mut AnyObject;
    }
    #[link(name = "CoreVideo", kind = "framework")]
    extern "C" {
        fn CVPixelBufferCreate(
            allocator: *const c_void,
            width: usize,
            height: usize,
            format: u32,
            attributes: *const c_void,
            out: *mut *mut Pixels,
        ) -> i32;
        fn CVPixelBufferLockBaseAddress(buffer: *mut Pixels, flags: u64) -> i32;
        fn CVPixelBufferUnlockBaseAddress(buffer: *mut Pixels, flags: u64) -> i32;
        fn CVPixelBufferGetBaseAddress(buffer: *mut Pixels) -> *mut c_void;
        fn CVPixelBufferGetBytesPerRow(buffer: *mut Pixels) -> usize;
    }
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGColorSpaceCreateDeviceRGB() -> *mut c_void;
        fn CGBitmapContextCreate(
            data: *mut c_void,
            width: usize,
            height: usize,
            bits: usize,
            row: usize,
            space: *mut c_void,
            info: u32,
        ) -> *mut c_void;
        fn CGContextSetRGBFillColor(context: *mut c_void, r: f64, g: f64, b: f64, a: f64);
        fn CGContextFillRect(context: *mut c_void, rect: Rect);
        fn CGContextDrawImage(context: *mut c_void, rect: Rect, image: *mut c_void);
        fn CGImageGetWidth(image: *mut c_void) -> usize;
        fn CGImageGetHeight(image: *mut c_void) -> usize;
    }
    #[link(name = "ImageIO", kind = "framework")]
    extern "C" {
        fn CGImageSourceCreateWithData(data: *const c_void, options: *const c_void) -> *mut c_void;
        fn CGImageSourceCreateImageAtIndex(
            source: *mut c_void,
            index: usize,
            options: *const c_void,
        ) -> *mut c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFDataCreate(allocator: *const c_void, bytes: *const u8, length: isize) -> *mut c_void;
        fn CFRelease(object: *const c_void);
    }

    /// A Core Foundation object of ours, released once.
    struct Owned(*mut c_void);
    impl Owned {
        fn new(object: *mut c_void, what: &str) -> Result<Owned, String> {
            if object.is_null() {
                return Err(what.into());
            }
            Ok(Owned(object))
        }
    }
    impl Drop for Owned {
        fn drop(&mut self) {
            // SAFETY: not null, created by us, released only here.
            unsafe { CFRelease(self.0) }
        }
    }

    fn image(jpeg: &[u8]) -> Result<Owned, String> {
        // SAFETY: the bytes are copied; each object is checked, then released once.
        unsafe {
            let data = CFDataCreate(null(), jpeg.as_ptr(), jpeg.len().cast_signed());
            let data = Owned::new(data, "no memory")?;
            let source = CGImageSourceCreateWithData(data.0, null());
            let source = Owned::new(source, "a picture could not be read")?;
            Owned::new(
                CGImageSourceCreateImageAtIndex(source.0, 0, null()),
                "a picture could not be read",
            )
        }
    }

    pub struct Writer {
        writer: Retained<AnyObject>,
        input: Retained<AnyObject>,
        adaptor: Retained<AnyObject>,
        width: usize,
        height: usize,
        /// The last picture written: it is on screen until the end.
        last: Vec<u8>,
    }

    impl Writer {
        /// Into `file`, at the size of its first picture.
        pub fn new(file: &Path, first: &[u8], bits: i64) -> Result<Writer, String> {
            let _ = std::fs::remove_file(file);
            let image = image(first)?;
            // SAFETY: a live image. H.264 takes even sizes only.
            let (width, height) = unsafe {
                (
                    CGImageGetWidth(image.0) & !1,
                    CGImageGetHeight(image.0) & !1,
                )
            };
            let path = std::ffi::CString::new(file.to_string_lossy().as_bytes())
                .map_err(|e| e.to_string())?;
            autoreleasepool(|_| {
                // SAFETY: Foundation and AVFoundation objects made and used on this thread only,
                // with the argument types their methods declare.
                unsafe {
                    let number = |n: i64| -> Retained<AnyObject> {
                        msg_send![class!(NSNumber), numberWithLongLong: n]
                    };
                    let table = || -> Retained<AnyObject> {
                        msg_send![class!(NSMutableDictionary), dictionary]
                    };
                    let set = |to: &AnyObject, key: *mut AnyObject, value: *const AnyObject| {
                        let _: () = msg_send![to, setObject: value, forKey: key];
                    };
                    let how = table();
                    set(&how, AVVideoAverageBitRateKey, &*number(bits));
                    set(&how, AVVideoMaxKeyFrameIntervalDurationKey, &*number(2));
                    set(
                        &how,
                        AVVideoProfileLevelKey,
                        AVVideoProfileLevelH264HighAutoLevel,
                    );
                    let settings = table();
                    set(&settings, AVVideoCodecKey, AVVideoCodecTypeH264);
                    set(&settings, AVVideoWidthKey, &*number(width as i64));
                    set(&settings, AVVideoHeightKey, &*number(height as i64));
                    set(&settings, AVVideoCompressionPropertiesKey, &*how);

                    let path: Retained<AnyObject> =
                        msg_send![class!(NSString), stringWithUTF8String: path.as_ptr()];
                    let url: Retained<AnyObject> =
                        msg_send![class!(NSURL), fileURLWithPath: &*path];
                    let made: Allocated<AnyObject> = msg_send![class!(AVAssetWriter), alloc];
                    let mut error: *mut AnyObject = null_mut();
                    let writer: Option<Retained<AnyObject>> = msg_send![
                        made, initWithURL: &*url, fileType: AVFileTypeMPEG4, error: &mut error
                    ];
                    let writer = writer.ok_or_else(|| said(error))?;
                    let made: Allocated<AnyObject> = msg_send![class!(AVAssetWriterInput), alloc];
                    let input: Retained<AnyObject> = msg_send![
                        made, initWithMediaType: AVMediaTypeVideo, outputSettings: &*settings
                    ];
                    let _: () = msg_send![&input, setExpectsMediaDataInRealTime: false];
                    let _: () = msg_send![&writer, setShouldOptimizeForNetworkUse: true];
                    let made: Allocated<AnyObject> =
                        msg_send![class!(AVAssetWriterInputPixelBufferAdaptor), alloc];
                    let adaptor: Retained<AnyObject> = msg_send![
                        made,
                        initWithAssetWriterInput: &*input,
                        sourcePixelBufferAttributes: null_mut::<AnyObject>()
                    ];
                    let _: () = msg_send![&writer, addInput: &*input];
                    let started: bool = msg_send![&writer, startWriting];
                    if !started {
                        return Err(why(&writer));
                    }
                    let _: () = msg_send![&writer, startSessionAtSourceTime: time(0.0)];
                    Ok(Writer {
                        writer,
                        input,
                        adaptor,
                        width,
                        height,
                        last: vec![],
                    })
                }
            })
        }

        /// `jpeg` from `at` seconds on, whole in the film's frame whatever its own size.
        pub fn write(&mut self, at: f64, jpeg: &[u8]) -> Result<(), String> {
            self.last.clear();
            self.last.extend_from_slice(jpeg);
            self.append(at, jpeg)
        }

        fn append(&self, at: f64, jpeg: &[u8]) -> Result<(), String> {
            autoreleasepool(|_| {
                let image = image(jpeg)?;
                let mut waited = 0;
                // SAFETY: the writer's own objects, on its thread.
                while !unsafe { msg_send![&self.input, isReadyForMoreMediaData] } {
                    waited += 1;
                    if waited > 1000 {
                        return Err(why(&self.writer));
                    }
                    std::thread::sleep(Duration::from_millis(5));
                }
                let mut pixels: *mut Pixels = null_mut();
                // SAFETY: a buffer of ours, written while locked, within its own row and height.
                unsafe {
                    let made = CVPixelBufferCreate(
                        null(),
                        self.width,
                        self.height,
                        BGRA,
                        null(),
                        &mut pixels,
                    );
                    let buffer = Owned::new(pixels.cast(), &format!("no memory ({made})"))?;
                    CVPixelBufferLockBaseAddress(pixels, 0);
                    let drawn = self.draw(pixels, &image);
                    CVPixelBufferUnlockBaseAddress(pixels, 0);
                    drawn?;
                    let fine: bool = msg_send![
                        &self.adaptor, appendPixelBuffer: pixels, withPresentationTime: time(at)
                    ];
                    drop(buffer);
                    if fine {
                        Ok(())
                    } else {
                        Err(why(&self.writer))
                    }
                }
            })
        }

        /// # Safety
        /// `pixels` is locked, at this film's size.
        #[allow(clippy::cast_precision_loss)]
        unsafe fn draw(&self, pixels: *mut Pixels, image: &Owned) -> Result<(), String> {
            let space = Owned::new(CGColorSpaceCreateDeviceRGB(), "no colours")?;
            let context = CGBitmapContextCreate(
                CVPixelBufferGetBaseAddress(pixels),
                self.width,
                self.height,
                8,
                CVPixelBufferGetBytesPerRow(pixels),
                space.0,
                BITMAP,
            );
            let context = Owned::new(context, "no canvas")?;
            let (width, height) = (self.width as f64, self.height as f64);
            let (w, h) = (
                CGImageGetWidth(image.0) as f64,
                CGImageGetHeight(image.0) as f64,
            );
            let whole = Rect {
                x: 0.0,
                y: 0.0,
                width,
                height,
            };
            CGContextSetRGBFillColor(context.0, 1.0, 1.0, 1.0, 1.0);
            CGContextFillRect(context.0, whole);
            let scale = (width / w).min(height / h);
            // A pixel lost to the even size is not worth a blurred picture.
            let (w, h) = if (w * scale - width).abs() < 2.0 && (h * scale - height).abs() < 2.0 {
                (width, height)
            } else {
                (w * scale, h * scale)
            };
            let area = Rect {
                x: (width - w) / 2.0,
                y: (height - h) / 2.0,
                width: w,
                height: h,
            };
            CGContextDrawImage(context.0, area, image.0);
            Ok(())
        }

        /// Ends the film at `at` seconds, its last picture held until then: it is written again
        /// there, since a file ends with its last picture whatever its session says.
        pub fn finish(self, at: f64) -> Result<(), String> {
            self.append(at - super::GAP, &self.last)?;
            let (tx, rx) = mpsc::channel();
            let done = RcBlock::new(move || {
                let _ = tx.send(());
            });
            // SAFETY: the writer's own objects, on its thread; the block outlives the wait.
            unsafe {
                let _: () = msg_send![&self.input, markAsFinished];
                let _: () = msg_send![&self.writer, endSessionAtSourceTime: time(at)];
                let _: () = msg_send![&self.writer, finishWritingWithCompletionHandler: &*done];
                rx.recv_timeout(Duration::from_secs(15))
                    .map_err(|_| "it did not end".to_string())?;
                let status: isize = msg_send![&self.writer, status];
                const COMPLETED: isize = 2;
                if status == COMPLETED {
                    Ok(())
                } else {
                    Err(why(&self.writer))
                }
            }
        }
    }

    /// What an `NSError` says.
    ///
    /// # Safety
    /// `error` is null or a live `NSError`.
    unsafe fn said(error: *mut AnyObject) -> String {
        let Some(error) = error.as_ref() else {
            return "macOS refused it".into();
        };
        let words: Retained<AnyObject> = msg_send![error, localizedDescription];
        let words: *const std::ffi::c_char = msg_send![&words, UTF8String];
        if words.is_null() {
            return "macOS refused it".into();
        }
        std::ffi::CStr::from_ptr(words)
            .to_string_lossy()
            .into_owned()
    }

    fn why(writer: &AnyObject) -> String {
        // SAFETY: a live AVAssetWriter; its error lives as long as the pool around the call.
        unsafe {
            let error: *mut AnyObject = msg_send![writer, error];
            said(error)
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod encoder {
    pub struct Writer;
    impl Writer {
        pub fn new(_: &std::path::Path, _: &[u8], _: i64) -> Result<Writer, String> {
            Err("filming a page needs macOS".into())
        }
        pub fn write(&mut self, _: f64, _: &[u8]) -> Result<(), String> {
            Ok(())
        }
        pub fn finish(self, _: f64) -> Result<(), String> {
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 0.001
    }

    #[test]
    fn stillness_and_dead_time_are_cut() {
        let start = Instant::now();
        let after = |s: f64| start + Duration::from_secs_f64(s);
        let mut clock = Clock::new(start);
        clock.left = ACTION;
        assert!(close(clock.at(after(0.5)), 0.5));
        // Nothing moved for 20 s.
        assert!(close(clock.at(after(20.5)), 0.5 + STILL));
        // A spinner turns for a minute between two calls: every picture is new, few are kept.
        clock.left = BETWEEN;
        for n in 1..600 {
            clock.at(after(20.5 + f64::from(n) * 0.1));
        }
        assert!(close(clock.out, 0.5 + STILL + BETWEEN));
        // The next step moves again at once.
        clock.left = ACTION;
        assert!(close(clock.at(after(80.5)), 0.5 + STILL + BETWEEN + 0.1));
        assert!(!clock.full());
    }

    #[test]
    fn a_film_has_an_end() {
        let start = Instant::now();
        let mut clock = Clock::new(start);
        clock.left = f64::MAX;
        for n in 1..400 {
            clock.at(start + Duration::from_millis(n * 500));
        }
        assert!(clock.full());
        assert!(close(clock.out, LONGEST));
    }

    #[test]
    fn a_step_lasts_what_it_shows() {
        assert!(budget("click", true, false) > budget("click", false, false));
        assert!(close(budget("open", false, false), LOADING));
        assert!(close(budget("wait", false, true), LOADING));
        // Time asked for by itself is an animation to watch.
        assert!(close(budget("wait", false, false), ACTION));
    }

    #[test]
    fn pictures_come_25_a_second_and_the_last_is_kept() {
        let mut reel = Reel::new();
        assert_eq!(reel.take(0.0, 'a'), [(0.0, 'a')]);
        assert!(reel.take(0.01, 'b').is_empty());
        assert!(reel.take(0.02, 'c').is_empty());
        // What stood on screen until the next change is in the film.
        assert_eq!(reel.take(0.5, 'd'), [(GAP, 'c'), (0.5, 'd')]);
        // Time stands still between two calls: only what is there at the end counts.
        assert!(reel.take(0.5, 'e').is_empty());
        assert!(reel.take(0.5, 'f').is_empty());
        assert_eq!(reel.rest(), Some((0.5 + GAP, 'f')));
    }

    #[test]
    fn notes_have_each_their_time() {
        let mut notes = Notes::default();
        notes.say(0.0, "a".into());
        assert!(close(notes.say(0.05, "b".into()), 0.2));
        assert!(close(notes.say(4.12345, "c".into()), 4.12));
        for _ in 0..30 {
            notes.say(9.0, "d".into());
        }
        assert_eq!((notes.all.len(), notes.lost), (MAX_NOTES, 13));
        assert!(notes.all.windows(2).all(|w| w[1].at > w[0].at));
    }

    #[test]
    fn a_page_is_drawn_as_large_as_a_clip_needs() {
        assert_eq!(scaled((1240.0, 1000.0), 2.0), (1600.0, 1290.0));
        assert_eq!(scaled((390.0, 700.0), 2.0), (780.0, 1400.0));
    }

    #[test]
    fn a_clip_says_how_long_it_is() {
        let dir = std::env::temp_dir().join(format!("logit-length-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let on = |name: &str, bytes: &[u8]| {
            let file = dir.join(name);
            std::fs::write(&file, bytes).unwrap();
            length(&file)
        };
        let part = |name: &[u8], inside: &[u8]| {
            let size = u32::try_from(inside.len() + 8).unwrap();
            [&size.to_be_bytes()[..], name, inside].concat()
        };
        let mut head = vec![0; 12];
        head.extend(600u32.to_be_bytes());
        head.extend(5400u32.to_be_bytes());
        let film = [
            part(b"ftyp", b"mp42"),
            part(b"mdat", &[7; 40]),
            part(b"moov", &part(b"mvhd", &head)),
        ]
        .concat();
        assert_eq!(on("a.mp4", &film), Some(9.0));
        assert_eq!(on("cut.mp4", &film[..60]), None);
        assert_eq!(on("no.mp4", b"not a film"), None);
        let mut webm = vec![0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x44, 0x89, 0x88];
        webm.extend(2500f64.to_bits().to_be_bytes());
        assert_eq!(on("a.webm", &webm), Some(2.5));
        assert_eq!(on("live.webm", &webm[..5]), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
