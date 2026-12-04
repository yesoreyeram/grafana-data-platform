import React from 'react';
import { EmbeddedScene, SceneFlexItem, SceneFlexLayout, SceneReactObject } from '@grafana/scenes';

/**
 * Wraps a React page body in an EmbeddedScene so management screens share the
 * SceneApp routing, breadcrumbs and page chrome with the data-driven scenes.
 */
export function reactScene<P extends object>(component: React.ComponentType<P>, props: P): EmbeddedScene {
  return new EmbeddedScene({
    body: new SceneFlexLayout({
      direction: 'column',
      children: [
        new SceneFlexItem({
          body: new SceneReactObject({ component: component as React.ComponentType<object>, props }),
        }),
      ],
    }),
  });
}
