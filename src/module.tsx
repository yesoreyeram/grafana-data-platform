import React from 'react';
import { AppPlugin } from '@grafana/data';
import { LinkButton, Stack, Text } from '@grafana/ui';
import { config } from '@grafana/runtime';

function Studio() {
  return (
    <Stack direction="column" gap={2} alignItems="flex-start">
      <Text element="h1" variant="h2">Grafana Data Studio</Text>
      <Text element="p">Query an approved HTTP endpoint and view the results in a Grafana table.</Text>
      <LinkButton href={config.appSubUrl + '/d/studio-demo/data-studio-demo'}>Open sample dashboard</LinkButton>
    </Stack>
  );
}

export const plugin = new AppPlugin().setRootPage(Studio);
