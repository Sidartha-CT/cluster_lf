// Copied verbatim from the LANforge Manager WebUI (~/nw/webGUI/frontend/src/theme/theme.js)
// so the two stay visually identical. Re-copy that file to pick up changes.
// src/theme/theme.js
import { createTheme } from '@mui/material/styles';
const INTER_FONT_FAMILY = '"Inter Variable", "Inter", system-ui, sans-serif';

// Create a beautiful blue and white theme
const managerTheme = createTheme({
  palette: {
    mode: 'light',
    primary: {
      main: '#1565C0',     // Deep blue
      light: '#42A5F5',    // Light blue
      dark: '#0D47A1',     // Darker blue
      contrastText: '#ffffff'
    },
    secondary: {
      main: '#1976D2',     // Material blue
      light: '#64B5F6',
      dark: '#1565C0',
    },
    background: {
      default: '#FAFAFA',  // Very light gray/white
      paper: '#FFFFFF'     // Pure white
    },
    text: {
      primary: '#1565C0',  // Blue text for headers
      secondary: '#666666' // Gray for secondary text
    },
    success: {
      main: '#2E7D32',
      light: '#4CAF50',
      dark: '#1B5E20'
    },
    error: {
      main: '#D32F2F',
      light: '#F44336',
      dark: '#C62828'
    },
    warning: {
      main: '#F57C00',
      light: '#FF9800',
      dark: '#E65100'
    },
    info: {
      main: '#1976D2',
      light: '#2196F3',
      dark: '#1565C0'
    }
  },
  typography: {
    fontFamily: INTER_FONT_FAMILY,
    htmlFontSize: 14,
    fontSize: 13,
    h1: {
      fontWeight: 700,
      color: '#1565C0'
    },
    h2: {
      fontWeight: 600,
      color: '#1565C0'
    },
    h3: {
      fontWeight: 600,
      color: '#1565C0'
    },
    h4: {
      fontWeight: 600,
      color: '#1565C0'
    },
    h5: {
      fontWeight: 500,
      color: '#1565C0'
    },
    h6: {
      fontWeight: 500,
      color: '#1565C0'
    },
    button: {
      textTransform: 'none',
      fontWeight: 600
    }
  },
  shape: {
    borderRadius: 8
  },
  components: {
    MuiButton: {
      defaultProps: {
        size: 'small',
        disableElevation: true,
      },
      styleOverrides: {
        root: {
          borderRadius: 8,
          textTransform: 'none',
          fontWeight: 600,
          padding: '6px 14px',
          boxShadow: 'none',
          '&:hover': {
            boxShadow: '0 4px 12px rgba(21, 101, 192, 0.3)',
            transform: 'translateY(-1px)'
          }
        },
        contained: {
          background: 'linear-gradient(135deg, #1565C0 0%, #0D47A1 100%)',
          '&:hover': {
            background: 'linear-gradient(135deg, #0D47A1 0%, #1565C0 100%)'
          }
        }
      }
    },
    MuiCard: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          boxShadow: '0 4px 16px rgba(21, 101, 192, 0.1)',
          border: '1px solid rgba(21, 101, 192, 0.08)'
        }
      }
    },
    MuiCardContent: {
      styleOverrides: {
        root: {
          padding: 16,
          '&:last-child': { paddingBottom: 16 },
        },
      },
    },
    MuiTextField: {
      defaultProps: {
        size: 'small',
      },
      styleOverrides: {
        root: {
          '& .MuiOutlinedInput-root': {
            borderRadius: 8,
            '& fieldset': {
              borderColor: 'rgba(21, 101, 192, 0.2)'
            },
            '&:hover fieldset': {
              borderColor: 'rgba(21, 101, 192, 0.4)'
            },
            '&.Mui-focused fieldset': {
              borderColor: '#1565C0',
              borderWidth: 2
            }
          },
          '& .MuiInputLabel-root': {
            color: '#666666',
            '&.Mui-focused': {
              color: '#1565C0'
            }
          }
        }
      }
    },
    MuiChip: {
      defaultProps: {
        size: 'small',
      },
      styleOverrides: {
        root: {
          borderRadius: 6,
          fontWeight: 500
        }
      }
    },
    MuiAlert: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          fontWeight: 500
        }
      }
    },
    MuiFormControl: {
      defaultProps: {
        size: 'small',
      },
    },
    MuiIconButton: {
      defaultProps: {
        size: 'small',
      },
    },
    MuiTable: {
      defaultProps: {
        size: 'small',
      },
    },
    MuiDialogTitle: {
      styleOverrides: {
        root: { padding: '14px 16px' },
      },
    },
    MuiDialogContent: {
      styleOverrides: {
        root: { padding: '12px 16px' },
      },
    },
    MuiDialogActions: {
      styleOverrides: {
        root: { padding: '10px 16px' },
      },
    },
    MuiTabs: {
      styleOverrides: {
        root: {
          minHeight: 40
        },
        indicator: {
          backgroundColor: '#1565C0',
          height: 3,
          borderRadius: '3px 3px 0 0'
        }
      }
    },
    MuiTab: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          fontWeight: 600,
          minHeight: 40,
          padding: '6px 12px',
          color: '#666666',
          '&.Mui-selected': {
            color: '#1565C0'
          }
        }
      }
    }
  }
});

const xiabTheme  = createTheme({
  palette: {
    mode: 'light',
    background: {
      default: '#ffffff',
      paper: '#ffffff',
    },
    text: {
      primary: '#000000',
    },
  },
  typography: {
    fontFamily: INTER_FONT_FAMILY,
  },
});

export default managerTheme;
export { xiabTheme , managerTheme };
