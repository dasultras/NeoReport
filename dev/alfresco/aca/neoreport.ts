import { AppConfigService } from "@alfresco/adf-core";
import { provideExtensionConfig, provideExtensions } from "@alfresco/adf-extensions";
import { getAppSelection, getCurrentFolder } from "@alfresco/aca-shared/store";
import { Store } from "@ngrx/store";
import { inject } from "@angular/core";
import { Actions, createEffect, ofType, provideEffects } from "@ngrx/effects";
import { tap, withLatestFrom } from "rxjs";
import { target } from "./target";

const openNeoReport = createEffect(
  (actions = inject(Actions), config = inject(AppConfigService), store = inject(Store)) =>
    actions.pipe(
      ofType("NEOREPORT_CREATE", "NEOREPORT_OPEN"),
      withLatestFrom(store.select(getCurrentFolder), store.select(getAppSelection)),
      tap(([action, folder, selection]) => {
        const path = target(action.type === "NEOREPORT_CREATE" ? folder : selection.first?.entry);
        if (!path) return;
        const url = new URL(path, config.get<string>("neoReportUrl"));
        if (url.protocol === "https:" || url.protocol === "http:") {
          window.open(url.href, "_blank", "noopener,noreferrer");
        }
      }),
    ),
  { functional: true, dispatch: false },
);

export const neoReport = [
  provideExtensionConfig(["neoreport.plugin.json"]),
  provideEffects({ openNeoReport }),
  provideExtensions({
    evaluators: {
      "neoreport.available": ({ selection }) => selection.count === 1 && !!target(selection.first?.entry),
    },
  }),
];
