async (page) => {
  const customer = {
    id: 'rotation-fixture', customerNo: 'CUS-ROTATION-FIXTURE', username: '密钥轮换联调客户',
    status: 'NORMAL', wallets: [], levelAssignments: [], groupAssignments: [],
    apiKey: { keyPrefix: 'mvx_fixture_old', createdAt: '2026-12-01T00:00:00Z', rotatedAt: null },
  };
  let rotations = 0;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let json = [];
    if (path.endsWith('/api-key/rotate')) {
      rotations++;
      if (await page.evaluate(() => window.__failRotation === true)) {
        return route.fulfill({ status: 503, json: { message: '模拟轮换失败，请稍后重试' } });
      }
      customer.apiKey = { keyPrefix: 'mvx_fixture_new', createdAt: '2026-12-01T00:00:00Z', rotatedAt: '2026-12-30T00:00:00Z' };
      json = { ...customer.apiKey, apiKey: 'mvx_fixture_new.MOCK_ONLY_NOT_A_REAL_KEY' };
    } else if (path.endsWith('/__rotation-test')) json = { rotations };
    else if (path.endsWith('/settings/me')) json = { roles: ['CUSTOMER_SERVICE'], displayName: '联调管理员', hasAvatar: false };
    else if (path.endsWith('/customers')) json = [customer];
    else if (path.endsWith('/customers/rotation-fixture')) json = customer;
    else if (path.endsWith('/recharges')) json = { items: [], nextCursor: null };
    else if (path.endsWith('/settings/declaration-fields')) json = { fields: [] };
    else if (path.endsWith('/settings/label-templates')) json = { templates: [], capabilities: [] };
    return route.fulfill({ json });
  });
  await page.addInitScript(() => {
    localStorage.setItem('movix.admin.token', 'MOCK_ONLY_NOT_A_REAL_TOKEN');
    localStorage.setItem('movix.admin.active-tab', 'customer-list');
    localStorage.setItem('movix.admin.tabs', JSON.stringify([{ key: 'home', label: '首页' }, { key: 'customer-list', label: '客户' }]));
  });
  await page.reload();
}
