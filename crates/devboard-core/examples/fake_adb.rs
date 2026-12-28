//! Stand-in for `adb` used by the desktop end-to-end test: answers like a Pixel 8 on USB.

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a == "-s") {
        args.drain(..2.min(args.len()));
    }
    let line = args.join(" ");
    let reply = match args.first().map(String::as_str) {
        Some("version") => "Android Debug Bridge version 1.0.41\nVersion 35.0.2",
        Some("devices") => {
            "List of devices attached\nFAKE8PIXEL\tdevice product:shiba model:Pixel_8 device:shiba transport_id:1\n"
        }
        Some("install") => {
            println!("Performing Streamed Install");
            std::thread::sleep(std::time::Duration::from_millis(500));
            if line.contains("incompatibile") {
                eprintln!("adb: failed to install: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match]");
                std::process::exit(1);
            }
            "Success"
        }
        Some("shell") => match line.as_str() {
            l if l.contains("ro.product.model") => "Pixel 8",
            l if l.contains("ro.product.manufacturer") => "Google",
            l if l.contains("version.release") => "15",
            l if l.contains("version.sdk") => "35",
            l if l.contains("cpu.abi") => "arm64-v8a",
            l if l.contains("dumpsys battery") => "  level: 82\n  status: 2",
            l if l.contains("wm size") => "Physical size: 1080x2400",
            _ => "",
        },
        _ => "",
    };
    println!("{reply}");
}
