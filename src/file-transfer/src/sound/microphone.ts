export function microphoneHint(error: unknown) {
    if (!(error instanceof DOMException)) return;
    switch (error.name) {
        case "NotAllowedError": return "Microphone blocked. Allow microphone access in site settings and try again.";
        case "NotFoundError": return "No microphone found. Connect one or use a device with a microphone.";
        case "NotReadableError": return "Microphone unavailable. Close other apps using it and try again.";
    }
}
