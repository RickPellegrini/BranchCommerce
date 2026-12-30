/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as administrativeDocuments from "../administrativeDocuments.js";
import type * as billing from "../billing.js";
import type * as billingAccess from "../billingAccess.js";
import type * as billingGateway from "../billingGateway.js";
import type * as billingSchema from "../billingSchema.js";
import type * as branchNotifyDb from "../branchNotifyDb.js";
import type * as branchOrganization from "../branchOrganization.js";
import type * as ops from "../ops.js";
import type * as opsSchema from "../opsSchema.js";
import type * as supply from "../supply.js";
import type * as supplySchema from "../supplySchema.js";
import type * as full from "../full.js";
import type * as fullSchema from "../fullSchema.js";
import type * as fullSync from "../fullSync.js";
import type * as homeAgenda from "../homeAgenda.js";
import type * as fullChanges from "../fullChanges.js";
import type * as cards from "../cards.js";
import type * as cardsSchema from "../cardsSchema.js";
import type * as cardsCore from "../cardsCore.js";
import type * as crons from "../crons.js";
import type * as dedupeHelpers from "../dedupeHelpers.js";
import type * as fiscal from "../fiscal.js";
import type * as fiscalSync from "../fiscalSync.js";
import type * as fiscalSyncSchema from "../fiscalSyncSchema.js";
import type * as fiscalWorker from "../fiscalWorker.js";
import type * as fiscalSchema from "../fiscalSchema.js";
import type * as fiscalImport from "../fiscalImport.js";
import type * as finance from "../finance.js";
import type * as mercadolivre from "../mercadolivre.js";
import type * as mercadopago from "../mercadopago.js";
import type * as migrations from "../migrations.js";
import type * as monitor from "../monitor.js";
import type * as monitorLogic from "../monitorLogic.js";
import type * as monitorRun from "../monitorRun.js";
import type * as mpCron from "../mpCron.js";
import type * as notifications from "../notifications.js";
import type * as onboarding from "../onboarding.js";
import type * as onboardingMail from "../onboardingMail.js";
import type * as onboardingMailCopy from "../onboardingMailCopy.js";
import type * as onboardingMailSchema from "../onboardingMailSchema.js";
import type * as onboardingSchema from "../onboardingSchema.js";
import type * as organizations from "../organizations.js";
import type * as outlook from "../outlook.js";
import type * as payables from "../payables.js";
import type * as pix from "../pix.js";
import type * as platformConsole from "../platformConsole.js";
import type * as platformOrganizations from "../platformOrganizations.js";
import type * as privateFileMigration from "../privateFileMigration.js";
import type * as privateFiles from "../privateFiles.js";
import type * as productAnalysis from "../productAnalysis.js";
import type * as products from "../products.js";
import type * as reimbursements from "../reimbursements.js";
import type * as settings from "../settings.js";
import type * as stock from "../stock.js";
import type * as storeCart from "../storeCart.js";
import type * as storeCatalog from "../storeCatalog.js";
import type * as storeCheckout from "../storeCheckout.js";
import type * as storeOrders from "../storeOrders.js";
import type * as storeReservations from "../storeReservations.js";
import type * as telegram from "../telegram.js";
import type * as verifiedIdentity from "../verifiedIdentity.js";
import type * as tenant from "../tenant.js";
import type * as tenantMigrationChecks from "../tenantMigrationChecks.js";
import type * as vtex from "../vtex.js";
import type * as vtexActions from "../vtexActions.js";
import type * as vtexFetch from "../vtexFetch.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  administrativeDocuments: typeof administrativeDocuments;
  billing: typeof billing;
  billingAccess: typeof billingAccess;
  billingGateway: typeof billingGateway;
  billingSchema: typeof billingSchema;
  branchNotifyDb: typeof branchNotifyDb;
  branchOrganization: typeof branchOrganization;
  ops: typeof ops;
  opsSchema: typeof opsSchema;
  supply: typeof supply;
  supplySchema: typeof supplySchema;
  full: typeof full;
  fullSchema: typeof fullSchema;
  fullSync: typeof fullSync;
  homeAgenda: typeof homeAgenda;
  fullChanges: typeof fullChanges;
  cards: typeof cards;
  cardsSchema: typeof cardsSchema;
  cardsCore: typeof cardsCore;
  crons: typeof crons;
  dedupeHelpers: typeof dedupeHelpers;
  fiscal: typeof fiscal;
  fiscalSync: typeof fiscalSync;
  fiscalSyncSchema: typeof fiscalSyncSchema;
  fiscalWorker: typeof fiscalWorker;
  fiscalSchema: typeof fiscalSchema;
  fiscalImport: typeof fiscalImport;
  finance: typeof finance;
  mercadolivre: typeof mercadolivre;
  mercadopago: typeof mercadopago;
  migrations: typeof migrations;
  monitor: typeof monitor;
  monitorLogic: typeof monitorLogic;
  monitorRun: typeof monitorRun;
  mpCron: typeof mpCron;
  notifications: typeof notifications;
  onboarding: typeof onboarding;
  onboardingMail: typeof onboardingMail;
  onboardingMailCopy: typeof onboardingMailCopy;
  onboardingMailSchema: typeof onboardingMailSchema;
  onboardingSchema: typeof onboardingSchema;
  organizations: typeof organizations;
  outlook: typeof outlook;
  payables: typeof payables;
  pix: typeof pix;
  platformConsole: typeof platformConsole;
  platformOrganizations: typeof platformOrganizations;
  privateFileMigration: typeof privateFileMigration;
  privateFiles: typeof privateFiles;
  productAnalysis: typeof productAnalysis;
  products: typeof products;
  reimbursements: typeof reimbursements;
  settings: typeof settings;
  stock: typeof stock;
  storeCart: typeof storeCart;
  storeCatalog: typeof storeCatalog;
  storeCheckout: typeof storeCheckout;
  storeOrders: typeof storeOrders;
  storeReservations: typeof storeReservations;
  telegram: typeof telegram;
  verifiedIdentity: typeof verifiedIdentity;
  tenant: typeof tenant;
  tenantMigrationChecks: typeof tenantMigrationChecks;
  vtex: typeof vtex;
  vtexActions: typeof vtexActions;
  vtexFetch: typeof vtexFetch;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  migrations: import("@convex-dev/migrations/_generated/component.js").ComponentApi<"migrations">;
};
