import { SimpleChange } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CrDetailComponent } from './cr-detail.component';
import { SessionService } from '../../session/session.service';
import { CrApiService } from '../../api/cr-api.service';
import { users } from '../../api/fixtures';
import { ReqUser } from '../../models/cr.models';

const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Creates the component without rendering it, so a test can configure CrApiService before ngOnInit. */
async function setup(user: ReqUser, id: string): Promise<ComponentFixture<CrDetailComponent>> {
	TestBed.configureTestingModule({
		imports: [CrDetailComponent],
		providers: [{ provide: SessionService, useValue: { user } }],
	});
	await TestBed.compileComponents();
	const fixture = TestBed.createComponent(CrDetailComponent);
	fixture.componentInstance.id = id;
	return fixture;
}

async function render(user: ReqUser, id: string): Promise<ComponentFixture<CrDetailComponent>> {
	const fixture = await setup(user, id);
	fixture.detectChanges(); // ngOnInit -> load()
	await settle(fixture);
	return fixture;
}

/** Waits for the mock API to resolve, then renders the result. */
async function settle(fixture: ComponentFixture<CrDetailComponent>, ms = 0): Promise<void> {
	await flush(ms);
	fixture.detectChanges();
}

function q<T extends HTMLElement = HTMLElement>(fixture: ComponentFixture<CrDetailComponent>, selector: string): T | null {
	return fixture.nativeElement.querySelector(selector);
}

function texts(fixture: ComponentFixture<CrDetailComponent>, selector: string): string[] {
	return Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll(selector)).map((el) => el.textContent?.trim() ?? '');
}

function click(fixture: ComponentFixture<CrDetailComponent>, selector: string): void {
	q(fixture, selector)?.click();
	fixture.detectChanges();
}

function typeReason(fixture: ComponentFixture<CrDetailComponent>, value: string): void {
	const textarea = q<HTMLTextAreaElement>(fixture, '.cr-actions__reason') as HTMLTextAreaElement;
	textarea.value = value;
	textarea.dispatchEvent(new Event('input'));
	fixture.detectChanges();
}

const status = (fixture: ComponentFixture<CrDetailComponent>) => q(fixture, '.cr-status')?.getAttribute('data-status');
const approveBtn = (fixture: ComponentFixture<CrDetailComponent>) => q<HTMLButtonElement>(fixture, '.cr-actions__approve');
const rejectBtn = (fixture: ComponentFixture<CrDetailComponent>) => q<HTMLButtonElement>(fixture, '.cr-actions__reject-btn');

describe('CrDetailComponent', () => {
	it('loads and renders the change request title', async () => {
		const fixture = await render(users.approver, 'CR-1');
		expect(fixture.nativeElement.querySelector('.cr-detail__header h2').textContent).toContain('Add 1 unit of SKU-A');
	});

	it('disables Approve for a read-only viewer on a pending CR', async () => {
		const fixture = await render(users.viewer, 'CR-1'); // viewer: cr_r_o only; CR-1 is PENDING_APPROVAL
		const approveBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.cr-actions__approve');
		expect(approveBtn.disabled).toBe(true);
	});

	describe('diff and totals', () => {
		it('marks each SKU row as changed or unchanged', async () => {
			const fixture = await render(users.approver, 'CR-1');
			const kinds = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.cr-diff__row')).map((row) => [
				row.querySelector('td')?.textContent?.trim(),
				row.getAttribute('data-kind'),
			]);
			expect(kinds).toEqual([
				['SKU-A', 'changed'],
				['SKU-B', 'unchanged'],
			]);
		});

		it('shows the formatted baseline total, new total and delta', async () => {
			const fixture = await render(users.approver, 'CR-1');
			const totals = q(fixture, '.cr-detail__totals')?.textContent?.replace(/\s+/g, ' ');
			expect(totals).toContain('USD 8,000.00 → USD 8,500.00');
			expect(q(fixture, '.cr-detail__delta')?.textContent).toContain('USD 500.00');
		});
	});

	describe('timeline', () => {
		it('renders entries oldest-first', async () => {
			const fixture = await render(users.approver, 'CR-1');
			expect(texts(fixture, '.cr-timeline__action')).toEqual(['CREATE', 'SUBMIT', 'SEND_FOR_APPROVAL']);
		});

		it('does not mutate the stored audit order when sorting', async () => {
			await render(users.approver, 'CR-1');
			const stored = await TestBed.inject(CrApiService).getChangeRequest(users.approver, 'CR-1');
			expect(stored.audit.map((e) => e.action)).toEqual(['SEND_FOR_APPROVAL', 'SUBMIT', 'CREATE']);
		});
	});

	describe('permissions', () => {
		it('offers Approve and Reject to an approver on a pending CR', async () => {
			const fixture = await render(users.approver, 'CR-1');
			expect(approveBtn(fixture)?.disabled).toBe(false);
			expect(q(fixture, '.cr-actions__reject')).not.toBeNull();
		});

		it('hides the reject section from a viewer', async () => {
			const fixture = await render(users.viewer, 'CR-1');
			expect(approveBtn(fixture)?.disabled).toBe(true);
			expect(q(fixture, '.cr-actions__reject')).toBeNull();
		});

		it.each([
			['CR-2', 'APPLIED'],
			['CR-3', 'DRAFT'],
		])('offers no action on %s (%s), even to an approver', async (id, expected) => {
			const fixture = await render(users.approver, id);
			expect(status(fixture)).toBe(expected);
			expect(approveBtn(fixture)?.disabled).toBe(true);
			expect(q(fixture, '.cr-actions__reject')).toBeNull();
		});
	});

	describe('load states', () => {
		it('shows the loading state while the request is in flight', async () => {
			const fixture = await setup(users.approver, 'CR-1');
			TestBed.inject(CrApiService).latencyMs = 20;
			fixture.detectChanges();
			expect(q(fixture, '.cr-detail__loading')).not.toBeNull();
			expect(q(fixture, '.cr-detail__header')).toBeNull();

			await settle(fixture, 30);
			expect(q(fixture, '.cr-detail__loading')).toBeNull();
			expect(q(fixture, '.cr-detail__header')).not.toBeNull();
		});

		it('shows the error state and recovers on Retry', async () => {
			const fixture = await setup(users.approver, 'CR-1');
			TestBed.inject(CrApiService).failNext = true;
			fixture.detectChanges();
			await settle(fixture);
			expect(q(fixture, '.cr-detail__error')?.textContent).toContain('Network error');
			expect(q(fixture, '.cr-detail__header')).toBeNull();

			click(fixture, '.cr-detail__error button');
			await settle(fixture);
			expect(q(fixture, '.cr-detail__error')).toBeNull();
			expect(q(fixture, '.cr-detail__header h2')?.textContent).toContain('Add 1 unit of SKU-A');
		});

		it('shows Not found for a CR from another org', async () => {
			const fixture = await render(users.approver, 'CR-9');
			expect(q(fixture, '.cr-detail__error')?.textContent).toContain('Not found');
			expect(q(fixture, '.cr-detail__header')).toBeNull();
		});
	});

	describe('approve', () => {
		it('shows the approved CR and its new timeline entry', async () => {
			const fixture = await render(users.approver, 'CR-1');
			click(fixture, '.cr-actions__approve');
			await settle(fixture);

			expect(status(fixture)).toBe('APPROVED');
			expect(texts(fixture, '.cr-timeline__action').pop()).toBe('APPROVE');
			expect(texts(fixture, '.cr-timeline__by').pop()).toBe('mona');
			expect(approveBtn(fixture)?.disabled).toBe(true);
		});

		it('sends only one request on a double click while the first is in flight', async () => {
			const fixture = await render(users.approver, 'CR-1');
			const api = TestBed.inject(CrApiService);
			api.latencyMs = 20;
			const approve = jest.spyOn(api, 'approve');

			// No change detection between the clicks: the button is still enabled in the DOM for the second one.
			approveBtn(fixture)?.click();
			approveBtn(fixture)?.click();
			fixture.detectChanges();
			expect(approveBtn(fixture)?.disabled).toBe(true);
			expect(approve).toHaveBeenCalledTimes(1);

			await settle(fixture, 30);
			expect(status(fixture)).toBe('APPROVED');
		});

		it('keeps the CR pending and allows a retry when the request fails', async () => {
			const fixture = await render(users.approver, 'CR-1');
			TestBed.inject(CrApiService).failNext = true;
			click(fixture, '.cr-actions__approve');
			await settle(fixture);

			expect(status(fixture)).toBe('PENDING_APPROVAL');
			expect(q(fixture, '.cr-actions__error')?.textContent).toContain('Network error');
			expect(approveBtn(fixture)?.disabled).toBe(false);
		});
	});

	describe('reject', () => {
		it.each([
			['empty', ''],
			['whitespace-only', '   '],
		])('blocks an %s reason and explains why after blur', async (_label, reason) => {
			const fixture = await render(users.approver, 'CR-1');
			typeReason(fixture, reason);
			expect(rejectBtn(fixture)?.disabled).toBe(true);
			expect(q(fixture, '.cr-actions__reason-error')).toBeNull();

			q(fixture, '.cr-actions__reason')?.dispatchEvent(new Event('blur'));
			fixture.detectChanges();
			expect(q(fixture, '.cr-actions__reason-error')?.textContent).toContain('Please enter a reason.');
		});

		it('shows the rejected CR with the trimmed reason as the note', async () => {
			const fixture = await render(users.approver, 'CR-1');
			typeReason(fixture, '  Price too high  ');
			click(fixture, '.cr-actions__reject-btn');
			await settle(fixture);

			expect(status(fixture)).toBe('REJECTED');
			expect(texts(fixture, '.cr-timeline__action').pop()).toBe('REJECT');
			expect(q(fixture, '.cr-timeline__note')?.textContent).toBe('Price too high');
		});

		it('keeps the typed reason and the status when the request fails', async () => {
			const fixture = await render(users.approver, 'CR-1');
			TestBed.inject(CrApiService).failNext = true;
			typeReason(fixture, 'Price too high');
			click(fixture, '.cr-actions__reject-btn');
			await settle(fixture);

			expect(status(fixture)).toBe('PENDING_APPROVAL');
			expect(q(fixture, '.cr-actions__error')?.textContent).toContain('Network error');
			expect(q<HTMLTextAreaElement>(fixture, '.cr-actions__reason')?.value).toBe('Price too high');
		});
	});

	describe('stale response', () => {
		it('ignores a slower earlier load after the id changes', async () => {
			const fixture = await setup(users.approver, 'CR-1');
			const api = TestBed.inject(CrApiService);
			api.latencyMs = 30;
			fixture.detectChanges(); // CR-1 in flight

			api.latencyMs = 10; // CR-2 resolves first, so the CR-1 response arrives last
			fixture.componentInstance.id = 'CR-2';
			fixture.componentInstance.ngOnChanges({ id: new SimpleChange('CR-1', 'CR-2', false) });

			await settle(fixture, 40);
			expect(q(fixture, '.cr-detail__header h2')?.textContent).toContain('Replace SKU-B supplier');
		});
	});
});
