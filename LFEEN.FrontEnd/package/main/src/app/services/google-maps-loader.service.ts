import { Injectable, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { environment } from 'src/environments/environment';

const SCRIPT_ID = 'google-maps-js-sdk';

@Injectable({ providedIn: 'root' })
export class GoogleMapsLoaderService {
  private translate = inject(TranslateService);
  private loadPromise: Promise<void> | null = null;

  // Loads the Google Maps JS SDK exactly once per page lifetime, no matter how many
  // components ask for it concurrently, and lets every caller share the same load state.
  // A failed load is retried on the next call.
  load(): Promise<void> {
    if ((window as any).google?.maps) {
      return Promise.resolve();
    }

    if (this.loadPromise) {
      return this.loadPromise;
    }

    this.loadPromise = new Promise<void>((resolve, reject) => {
      // While a load is in flight, loadPromise is set and we never get here. So a
      // script tag left in the DOM without google.maps is a failed load: its
      // load/error events already fired and will never fire again, so listening to it
      // would hang forever. Drop it and request the SDK again.
      document.getElementById(SCRIPT_ID)?.remove();

      const script = document.createElement('script');
      script.id = SCRIPT_ID;
      script.src = this.buildSrc();
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        script.remove();
        this.loadPromise = null;
        reject(new Error('Failed to load Google Maps script'));
      };
      document.head.appendChild(script);
    });

    return this.loadPromise;
  }

  // The SDK fixes its UI language when it loads (it can't switch later without a page
  // reload), so ask for the app's current language up front.
  private buildSrc(): string {
    const lang = (this.translate.currentLang || this.translate.defaultLang) === 'en' ? 'en' : 'ar';
    const params = new URLSearchParams({
      key: environment.googleMapsApiKey,
      language: lang,
      region: 'SA'
    });
    return `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
  }
}
