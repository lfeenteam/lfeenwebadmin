import { Component } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { FormControl, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { By } from '@angular/platform-browser';
import { NumericInputDirective } from './numeric-input.directive';

@Component({
  standalone: true,
  imports: [FormsModule, ReactiveFormsModule, NumericInputDirective],
  template: `
    <input id="days" type="text" appNumericInput [(ngModel)]="days" />
    <input id="price" type="text" appNumericInput="decimal" [(ngModel)]="price" />
    <input id="order" type="text" appNumericInput [formControl]="order" />
  `,
})
class HostComponent {
  days: number | null = 7;
  price: number | null = null;
  order = new FormControl<number | null>(3, [Validators.required, Validators.min(1), Validators.max(99)]);
}

describe('NumericInputDirective (BUG-2958)', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  const input = (id: string) => fixture.debugElement.query(By.css('#' + id)).nativeElement as HTMLInputElement;
  const type = (id: string, value: string) => {
    const el = input(id);
    el.value = value;
    el.dispatchEvent(new Event('input'));
  };

  beforeEach(fakeAsync(() => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    fixture.detectChanges();
    tick();
  }));

  it('shows the model value', () => {
    expect(input('days').value).toBe('7');
    expect(input('order').value).toBe('3');
  });

  it('turns typed or pasted Arabic digits into a number (ngModel)', () => {
    type('days', '١٤');
    expect(input('days').value).toBe('14');
    expect(host.days).toBe(14);
  });

  it('drops letters and gives null for an empty field', () => {
    type('days', 'ab');
    expect(input('days').value).toBe('');
    expect(host.days).toBeNull();
  });

  it('keeps one decimal mark in decimal mode, Arabic «٫» included', () => {
    type('price', '١٢٫٥');
    expect(input('price').value).toBe('12.5');
    expect(host.price).toBe(12.5);
    type('price', '١٥٠');
    expect(host.price).toBe(150);
  });

  it('validates the converted value (reactive forms)', () => {
    type('order', '١٤');
    expect(host.order.value).toBe(14);
    expect(host.order.valid).toBeTrue();
    type('order', '١٤٠');
    expect(host.order.hasError('max')).toBeTrue();
    type('order', '');
    expect(host.order.hasError('required')).toBeTrue();
  });

  it('decimal mode keeps «1.5» so a whole-number check can still flag it (BUG-3887)', () => {
    // Day/count fields use decimal mode: «1.5» must not silently become 15.
    type('price', '١٫٥');
    expect(input('price').value).toBe('1.5');
    expect(host.price).toBe(1.5);
    expect(Number.isInteger(host.price)).toBeFalse();
  });

  it('follows the control being disabled', () => {
    host.order.disable();
    expect(input('order').disabled).toBeTrue();
  });
});
