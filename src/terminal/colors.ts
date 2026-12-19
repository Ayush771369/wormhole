import chalk from "chalk";

export const theme = {
  primary: chalk.greenBright,
  dim: chalk.green,
  cyan: chalk.cyanBright,
  amber: chalk.yellowBright,
  red: chalk.redBright,
  white: chalk.white,
  gray: chalk.gray,
  bold: chalk.bold,
};

export const TAG = {
  system: theme.primary("[ SYSTEM ]"),
  network: theme.cyan("[ NETWORK ]"),
  security: theme.amber("[ SECURITY ]"),
  transfer: theme.cyan("[ TRANSFER ]"),
  status: theme.primary("[ STATUS ]"),
  success: theme.primary("[ SUCCESS ]"),
  warn: theme.amber("[ WARN ]"),
  error: theme.red("[ ERROR ]"),
  info: theme.gray("[ INFO ]"),
};
