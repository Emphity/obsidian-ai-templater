import type { App } from "obsidian";
import { Modal, Notice, Setting } from "obsidian";

// modal that asks for the vault password and verifies it by trying to
// decrypt one of the stored keys; on success the plugin keeps the derived
// key in memory for the rest of the session
export class PasswordModal extends Modal {
	private title: string;
	// true when no encrypted keys exist yet: asks to confirm the password
	private confirmMode: boolean;
	// returns true when the password was accepted
	private verify: (password: string) => Promise<boolean>;
	private errorEl: HTMLElement | null = null;

	constructor(
		app: App,
		title: string,
		verify: (password: string) => Promise<boolean>,
		options?: { confirmMode?: boolean },
	) {
		super(app);
		this.title = title;
		this.verify = verify;
		this.confirmMode = options?.confirmMode ?? false;
	}

	onOpen(): void {
		this.contentEl.empty();
		this.titleEl.setText(this.title);
		this.startCapsLockTracking();

		let password = "";
		let confirm = "";

		const passwordSetting = new Setting(this.contentEl).setName("Password");
		passwordSetting.addText((text) => {
			this.attachCapsLockWarning(text.inputEl, passwordSetting.settingEl);
			text.inputEl.type = "password";
			text.setPlaceholder("Password");
			text.onChange((value) => {
				password = value;
				if (this.errorEl) {
					this.errorEl.setText("");
				}
			});
			text.inputEl.addEventListener("keydown", (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					void this.submit(password, confirm, () => this.close());
				}
			});
		});

		if (this.confirmMode) {
			const confirmSetting = new Setting(this.contentEl).setName(
				"Confirm password",
			);
			confirmSetting.addText((text) => {
				this.attachCapsLockWarning(text.inputEl, confirmSetting.settingEl);
				text.inputEl.type = "password";
				text.setPlaceholder("Repeat password");
				text.onChange((value) => {
					confirm = value;
					if (this.errorEl) {
						this.errorEl.setText("");
					}
				});
				text.inputEl.addEventListener("keydown", (event) => {
					if (event.key === "Enter") {
						event.preventDefault();
						void this.submit(password, confirm, () => this.close());
					}
				});
			});
		}

		this.errorEl = this.contentEl.createDiv({ cls: "ait-unlock-error" });

		new Setting(this.contentEl)
			.addButton((button) => {
				button
					.setButtonText(this.confirmMode ? "Set password" : "Unlock")
					.setCta()
					.onClick(() => {
						void this.submit(password, confirm, () => this.close());
					});
			})
			.addButton((button) => {
				button.setButtonText("Cancel").onClick(() => this.close());
			});
	}

	// Caps Lock warning: browsers only expose the lock state on keyboard
	// events, so it is tracked globally from the moment the modal opens.
	// Chromium (notably on Linux) reports the pre-toggle state on the
	// CapsLock key itself, so its keydown flips the tracked state instead
	// of trusting the reported value; typed letters are also checked
	// against the shift state as a ground-truth fallback.
	private capsLockFields: Array<{
		input: HTMLInputElement;
		warning: HTMLElement;
	}> = [];
	private capsLockKnown = false;
	private capsLockOn = false;
	private lastShift = false;

	private readonly trackCapsLock = (event: KeyboardEvent): void => {
		this.lastShift = event.shiftKey;
		if (event.key === "CapsLock") {
			// lock keys do not auto-repeat: each keydown is one toggle
			if (event.type === "keydown") {
				this.capsLockOn = this.capsLockKnown
					? !this.capsLockOn
					: !(event.getModifierState?.("CapsLock") ?? false);
				this.capsLockKnown = true;
				this.updateCapsLockWarnings();
			}
			return;
		}
		if (typeof event.getModifierState !== "function") return;
		this.capsLockOn = event.getModifierState("CapsLock");
		this.capsLockKnown = true;
		this.updateCapsLockWarnings();
	};

	private attachCapsLockWarning(
		input: HTMLInputElement,
		settingEl: HTMLElement,
	): void {
		const warning = createDiv({
			cls: "ait-capslock-warning",
			text: "⚠ Caps Lock is on",
		});
		warning.hide();
		settingEl.insertAdjacentElement("afterend", warning);
		this.capsLockFields.push({ input, warning });

		input.addEventListener("focus", () => this.updateCapsLockWarnings());
		input.addEventListener("blur", () => warning.hide());
		// typed letters reveal the real state: an uppercase letter without
		// shift (or lowercase with shift) means Caps Lock is on
		input.addEventListener("input", (event) => {
			const data = (event as InputEvent).data ?? "";
			for (const ch of data) {
				if (!/[a-zA-Z]/.test(ch)) continue;
				const isUpper = ch === ch.toUpperCase();
				this.capsLockKnown = true;
				this.capsLockOn = isUpper !== this.lastShift;
				this.updateCapsLockWarnings();
			}
		});
	}

	private updateCapsLockWarnings(): void {
		for (const { input, warning } of this.capsLockFields) {
			warning.toggle(
				this.capsLockKnown &&
					this.capsLockOn &&
					document.activeElement === input,
			);
		}
	}

	private startCapsLockTracking(): void {
		document.addEventListener("keydown", this.trackCapsLock, true);
		document.addEventListener("keyup", this.trackCapsLock, true);
	}

	private stopCapsLockTracking(): void {
		document.removeEventListener("keydown", this.trackCapsLock, true);
		document.removeEventListener("keyup", this.trackCapsLock, true);
		this.capsLockFields = [];
		this.capsLockKnown = false;
		this.capsLockOn = false;
	}

	private async submit(
		password: string,
		confirm: string,
		onSuccess: () => void,
	): Promise<void> {
		if (!password) return;
		if (this.confirmMode && password !== confirm) {
			if (this.errorEl) this.errorEl.setText("Passwords do not match.");
			new Notice("Passwords do not match.", 5000);
			return;
		}
		const ok = await this.verify(password);
		if (ok) {
			onSuccess();
		} else {
			new Notice("Wrong password.", 5000);
		}
	}

	onClose(): void {
		this.stopCapsLockTracking();
		this.contentEl.empty();
	}
}
