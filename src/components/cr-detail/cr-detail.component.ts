import { Component, Input, OnChanges, OnInit, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { CrApiService } from '../../api/cr-api.service';
import { SessionService } from '../../session/session.service';
import { CrDetail, TimelineEntry } from '../../models/cr.models';
import { idle, loading, ViewState } from '../../common/view-state';
import { computeDiff, DiffRow } from '../diff.util';
import { formatMoney } from '../../common/money.util';
import { canApprovePolicy } from '../../common/permissions';

/**
 * Change Request DETAIL page: loads a CR and renders the diff/preview, the approval timeline, and
 * permission-aware Approve/Reject actions. `load`, the diff binding, and the template skeleton are
 * provided; the timeline ordering, permission gating, actions, and reject validation are yours.
 */
@Component({
	selector: 'app-cr-detail',
	standalone: true,
	imports: [CommonModule, ReactiveFormsModule],
	templateUrl: './cr-detail.component.html',
})
export class CrDetailComponent implements OnInit, OnChanges {
	@Input() id!: string;

	state: ViewState<CrDetail> = idle();
	submitting = false;
	actionError?: string;
	rejectControl = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/\S/)] });
	/** Bumped by every load(); async results from an older sequence are stale and ignored. */
	private loadSeq = 0;
	constructor(private readonly api: CrApiService, private readonly session: SessionService) {}

	ngOnInit(): void {
		void this.load();
	}

	ngOnChanges(changes: SimpleChanges): void {
		// The first change is skipped because ngOnInit handles the initial load.
		if (changes['id'] && !changes['id'].firstChange) void this.load();
	}

	async load(): Promise<void> {
		const seq = ++this.loadSeq;
		this.state = loading();
		this.actionError = undefined;
		this.submitting = false;
		this.rejectControl.reset();
		try {
			const detail = await this.api.getChangeRequest(this.session.user, this.id);
			if (seq !== this.loadSeq) return;
			this.state = { status: 'loaded', data: detail };
		} catch (err) {
			if (seq !== this.loadSeq) return;
			this.state = { status: 'error', data: null, error: (err as Error).message };
		}
	}

	get detail(): CrDetail | null {
		return this.state.data;
	}

	get diff(): DiffRow[] {
		return this.detail ? computeDiff(this.detail.baselineLineItems, this.detail.proposedLineItems) : [];
	}

	/** Approval timeline, oldest-first. */
	get timeline(): TimelineEntry[] {
		const audit = this.detail?.audit ?? [];
		return [...audit].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
	}

	/** Whether the current user may approve the loaded CR. */
	get canApprove(): boolean {
		return this.detail?.status === 'PENDING_APPROVAL' && canApprovePolicy(this.session.user);
	}

	get canReject(): boolean {
		return this.canApprove;
	}

	fmt(amount: number): string {
		return this.detail ? formatMoney(amount, this.detail.currency) : String(amount);
	}

	async approve(): Promise<void> {
		if (!this.detail || !this.canApprove || this.submitting) return;
		const id = this.detail.id;
		await this.runAction(() => this.api.approve(this.session.user, id, new Date().toISOString()));
	}

	async reject(): Promise<void> {
		if (!this.detail || !this.canReject || this.submitting) return;
		if (this.rejectControl.invalid) {
			this.rejectControl.markAsTouched(); // show "Please enter a reason."
			return;
		}
		const id = this.detail.id;
		const reason = this.rejectControl.value.trim();
		const ok = await this.runAction(() => this.api.reject(this.session.user, id, new Date().toISOString(), reason));
		if (ok) this.rejectControl.reset();
	}

	/**
	 * Shared action flow: one action at a time; on success show the updated CR,
	 * on failure keep the current CR on screen and show an error.
	 */
	private async runAction(call: () => Promise<CrDetail>): Promise<boolean> {
		const seq = this.loadSeq;
		this.submitting = true;
		this.actionError = undefined;
		try {
			const updated = await call();
			if (seq !== this.loadSeq) return false;
			this.state = { status: 'loaded', data: updated };
			return true;
		} catch (err) {
			if (seq !== this.loadSeq) return false;
			this.actionError = `Action failed: ${(err as Error).message}. Nothing was changed, please try again.`;
			return false;
		} finally {
			if (seq === this.loadSeq) this.submitting = false;
		}
	}
}
