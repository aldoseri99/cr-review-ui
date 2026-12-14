import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CrListComponent } from './cr-list.component';
import { SessionService } from '../../session/session.service';
import { CrApiService } from '../../api/cr-api.service';
import { users } from '../../api/fixtures';
import { ReqUser } from '../../models/cr.models';

const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Set up TestBed; `configureApi` runs before the first render so it can set failNext/latencyMs. */
async function setup(user: ReqUser, configureApi?: (api: CrApiService) => void): Promise<ComponentFixture<CrListComponent>> {
	TestBed.configureTestingModule({
		imports: [CrListComponent],
		providers: [{ provide: SessionService, useValue: { user } }],
	});
	await TestBed.compileComponents();
	configureApi?.(TestBed.inject(CrApiService));
	return TestBed.createComponent(CrListComponent);
}

async function render(user: ReqUser, configureApi?: (api: CrApiService) => void): Promise<ComponentFixture<CrListComponent>> {
	const fixture = await setup(user, configureApi);
	fixture.detectChanges(); // ngOnInit -> load()
	await flush(); // let the mock API resolve
	fixture.detectChanges(); // render the loaded/empty/error state
	return fixture;
}

function q(fixture: ComponentFixture<CrListComponent>, selector: string): HTMLElement | null {
	return fixture.nativeElement.querySelector(selector);
}

function rowIds(fixture: ComponentFixture<CrListComponent>): string[] {
	return Array.from(fixture.nativeElement.querySelectorAll('.cr-list__row')).map(
		(r) => (r as HTMLElement).querySelector('td')?.textContent?.trim() ?? '',
	);
}

function chooseStatus(fixture: ComponentFixture<CrListComponent>, status: string): void {
	const select = q(fixture, '.cr-list__filter') as HTMLSelectElement;
	select.value = status;
	select.dispatchEvent(new Event('change'));
	fixture.detectChanges();
}

describe('CrListComponent', () => {
	it('renders a row per change request in the user org', async () => {
		const fixture = await render(users.approver);
		expect(fixture.nativeElement.querySelectorAll('.cr-list__row').length).toBe(3); // org-alpha: CR-1, CR-2, CR-3
	});

	it('shows the empty state when the org has no change requests', async () => {
		const fixture = await render({ id: 'x', orgCode: 'org-empty', policies: ['cr_r_o'] });
		expect(q(fixture, '.cr-list__empty')).not.toBeNull();
		expect(q(fixture, '.cr-list__table')).toBeNull();
	});

	it('shows only the caller org rows', async () => {
		const fixture = await render(users.otherOrg);
		expect(rowIds(fixture)).toEqual(['CR-9']);
	});

	it('shows the loading state while the request is in flight', async () => {
		const fixture = await setup(users.approver, (api) => (api.latencyMs = 20));
		fixture.detectChanges();
		expect(q(fixture, '.cr-list__loading')).not.toBeNull();
		expect(q(fixture, '.cr-list__table')).toBeNull();

		await flush(30);
		fixture.detectChanges();
		expect(q(fixture, '.cr-list__loading')).toBeNull();
		expect(q(fixture, '.cr-list__table')).not.toBeNull();
	});

	it('shows the error state and recovers on Retry', async () => {
		const fixture = await render(users.approver, (api) => (api.failNext = true));
		expect(q(fixture, '.cr-list__error')?.textContent).toContain('Network error');
		expect(q(fixture, '.cr-list__table')).toBeNull();

		(q(fixture, '.cr-list__error button') as HTMLButtonElement).click();
		await flush();
		fixture.detectChanges();
		expect(q(fixture, '.cr-list__error')).toBeNull();
		expect(rowIds(fixture)).toEqual(['CR-1', 'CR-2', 'CR-3']);
	});

	describe('status filter', () => {
		it('narrows the rendered rows to the chosen status', async () => {
			const fixture = await render(users.approver);
			chooseStatus(fixture, 'PENDING_APPROVAL');
			expect(rowIds(fixture)).toEqual(['CR-1']);
			expect(fixture.componentInstance.visibleRows.map((r) => r.id)).toEqual(['CR-1']);
		});

		it('shows every row again for ALL', async () => {
			const fixture = await render(users.approver);
			chooseStatus(fixture, 'DRAFT');
			chooseStatus(fixture, 'ALL');
			expect(rowIds(fixture)).toEqual(['CR-1', 'CR-2', 'CR-3']);
		});

		it('shows a no-match message (not a blank table) when nothing matches', async () => {
			const fixture = await render(users.approver);
			chooseStatus(fixture, 'REJECTED');
			expect(rowIds(fixture)).toEqual([]);
			expect(q(fixture, '.cr-list__no-match')?.textContent).toContain('REJECTED');
			expect(q(fixture, '.cr-list__empty')).toBeNull();
		});
	});
});
