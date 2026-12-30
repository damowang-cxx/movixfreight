import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@ant-design/v5-patch-for-react-19';
import { ConfigProvider, type ThemeConfig } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';
import './styles.css';
import { AdminApp } from './admin-app';

const adminTheme: ThemeConfig = {
  token: {
    colorPrimary: '#1762c7',
    colorInfo: '#1762c7',
    colorSuccess: '#087859',
    colorWarning: '#b95a09',
    colorError: '#c53740',
    colorText: '#18334c',
    colorTextHeading: '#102b45',
    colorTextSecondary: '#586e83',
    colorBorder: '#cdd9e5',
    colorBorderSecondary: '#e1e9f1',
    colorBgLayout: '#f1f5fa',
    colorBgMask: 'rgba(10, 30, 52, 0.42)',
    fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    fontSizeHeading2: 22,
    borderRadius: 7,
    controlHeight: 36,
  },
  components: {
    Menu: {
      darkItemBg: '#102b45', darkSubMenuItemBg: '#0c243b',
      darkItemColor: '#c8d8e9', darkItemHoverBg: '#1b3a57', darkItemSelectedBg: '#1a5eae',
      itemHeight: 42, itemMarginBlock: 4, itemBorderRadius: 7, iconSize: 17,
    },
    Table: {
      headerBg: '#f2f6fa', headerColor: '#405973', headerSplitColor: 'transparent',
      rowHoverBg: '#f6faff', rowSelectedBg: '#eaf3ff', rowSelectedHoverBg: '#e1eeff',
      cellPaddingBlock: 12, cellPaddingInline: 14, cellPaddingBlockSM: 9, cellPaddingInlineSM: 12,
    },
    Button: { primaryShadow: 'none', defaultShadow: 'none', fontWeight: 500 },
    Card: { headerHeight: 48, headerFontSize: 16, bodyPadding: 20 },
    Form: { labelColor: '#405973', itemMarginBottom: 18 },
    Collapse: { headerBg: '#f7f9fc' },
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

