import { video } from '@video/renderer';

import { THEME } from './helpers';

export default video({
  name: 'wait',
  duration: 6,
  theme: THEME,
  render: (f) => f.clear(),
});
