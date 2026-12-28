//! The window's ground, natively: the window is always made transparent (its webview can't
//! become so later), the page paints its own colour over it, and when that colour lets the
//! desktop through, macOS blurs what is behind (an NSVisualEffectView behind the window, as Yab
//! does). The window itself is told it is opaque unless the desktop shows bare: a non-opaque one
//! costs WindowServer half the GPU all the time, even still. The blur looks the same either way.

use tauri::window::{Effect, EffectState, EffectsBuilder};
use tauri::{Runtime, Window};

/// The material for each of the picker's choices: none for an opaque or plainly clear ground,
/// a light frost (sidebar) for soft, Yab's heavier, darker HUD for strong. macOS gives no
/// blur radius: the materials are the scale.
pub fn material(effect: &str) -> Result<Option<Effect>, String> {
    match effect {
        "solid" | "clear" => Ok(None),
        "soft" => Ok(Some(Effect::Sidebar)),
        "strong" => Ok(Some(Effect::HudWindow)),
        other => Err(format!("unknown window effect: {other}")),
    }
}

/// Puts the material behind the window, or takes it away; live, no window remade.
#[tauri::command]
pub fn window_ground<R: Runtime>(window: Window<R>, effect: String) -> Result<(), String> {
    let config = material(&effect)?.map(|m| {
        EffectsBuilder::new()
            .effect(m)
            // Active even when the window isn't in front, so it doesn't go flat on blur.
            .state(EffectState::Active)
            .build()
    });
    window.set_effects(config).map_err(|e| e.to_string())?;
    set_opaque(&window, is_opaque(&effect))
}

/// Only plain transparency, with no material under it, needs a window that isn't opaque.
fn is_opaque(effect: &str) -> bool {
    effect != "clear"
}

/// Tells macOS whether the window covers what is behind it. On the main thread only.
pub fn set_opaque<R: Runtime>(window: &Window<R>, opaque: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use objc2::rc::Retained;
        use objc2::runtime::AnyObject;
        use objc2::{class, msg_send};

        let ns_window = window
            .ns_window()
            .map_err(|e| e.to_string())?
            .cast::<AnyObject>();
        // SAFETY: Tauri's live NSWindow, used on the main thread (setup, a sync command).
        unsafe {
            let color: Retained<AnyObject> = if opaque {
                msg_send![class!(NSColor), windowBackgroundColor]
            } else {
                msg_send![class!(NSColor), clearColor]
            };
            let _: () = msg_send![ns_window, setBackgroundColor: &*color];
            let _: () = msg_send![ns_window, setOpaque: opaque];
            let _: () = msg_send![ns_window, invalidateShadow];
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, opaque);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_choice_has_its_material() {
        assert!(material("solid").unwrap().is_none());
        assert!(material("clear").unwrap().is_none());
        assert!(matches!(material("soft").unwrap(), Some(Effect::Sidebar)));
        assert!(matches!(
            material("strong").unwrap(),
            Some(Effect::HudWindow)
        ));
        assert!(material("frosted").is_err());
    }

    #[test]
    fn only_bare_transparency_is_not_opaque() {
        assert!(!is_opaque("clear"));
        for effect in ["solid", "soft", "strong"] {
            assert!(is_opaque(effect));
        }
    }
}
