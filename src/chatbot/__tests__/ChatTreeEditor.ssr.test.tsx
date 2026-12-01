// @vitest-environment node
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ChatTreeEditor } from '../editor';

describe('ChatTreeEditor on the server', () => {
  it('imports without a window and renders nothing (client only)', () => {
    expect(typeof window).toBe('undefined');
    const html = renderToString(<ChatTreeEditor languages={['en']} />);
    expect(html).toBe('');
  });
});
