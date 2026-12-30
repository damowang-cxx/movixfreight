import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@ant-design/v5-patch-for-react-19';
import { ConfigProvider, type ThemeConfig } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';
import './styles.css';
import { AdminApp } from './admin-app';

const primary = '#25535e';
const panel = '#f5f8f7';
const edge = '#b7cbce';
const workspace = '#e0e9e9';
const sidebar = '#bdcfd1';
const selected = '#a8c2c5';
const tableHead = '#cfddde';
const heading = '#192f37';
const muted = '#415b62';

const adminTheme: ThemeConfig = {
  token: {
    colorPrimary: primary,
    colorInfo: primary,
    colorSuccess: '#087859',
    colorWarning: '#b95a09',
    colorError: '#c53740',
    colorText: heading,
    colorTextHeading: heading,
    colorTextSecondary: muted,
    colorTextPlaceholder: '#526c72',
    colorBorder: '#a3b8bb',
    colorBorderSecondary: '#d5e0e0',
    colorBgBase: panel,
    colorBgContainer: panel,
    colorBgElevated: panel,
    colorBgLayout: workspace,
    colorBgMask: 'rgba(21, 43, 51, 0.40)',
    fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    fontSizeHeading2: 22,
    borderRadius: 7,
    controlHeight: 36,
  },
  components: {
    Menu: {
      itemBg: sidebar, subMenuItemBg: sidebar, popupBg: sidebar,
      itemColor: '#314d55', itemHoverColor: heading, itemSelectedColor: '#173b44',
      itemHoverBg: '#b2c8ca', itemActiveBg: selected, itemSelectedBg: selected,
      itemHeight: 40, itemMarginBlock: 4, itemBorderRadius: 6, iconSize: 16,
    },
    Table: {
      headerBg: tableHead, headerColor: '#2a4b53', headerSplitColor: 'transparent',
      rowHoverBg: '#e5eeee', rowSelectedBg: '#deebeb', rowSelectedHoverBg: '#d5e6e6',
      cellPaddingBlock: 12, cellPaddingInline: 14, cellPaddingBlockSM: 9, cellPaddingInlineSM: 12,
    },
    Button: { primaryShadow: 'none', defaultShadow: 'none', fontWeight: 500 },
    Card: { headerHeight: 48, headerFontSize: 16, bodyPadding: 20 },
    Form: { labelColor: muted, itemMarginBottom: 18 },
    Collapse: { headerBg: '#d7e4e5', colorBorder: edge },
    Modal: { titleFontSize: 18 },
  },
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider theme={adminTheme} locale={zhCN}>
      <AdminApp />
    </ConfigProvider>
  </StrictMode>,
);

