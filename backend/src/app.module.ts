import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { BusinessUnitsModule } from './business-units/business-units.module';
import { TeamsModule } from './teams/teams.module';
import { ProjectsModule } from './projects/projects.module';
import { ProductsModule } from './products/products.module';
import { ProductDocumentsModule } from './product-documents/product-documents.module';
import { OrganizationDocumentsModule } from './organization-documents/organization-documents.module';
import { ProductComponentsModule } from './product-components/product-components.module';
import { ProductTeamMembersModule } from './product-team-members/product-team-members.module';
import { RequirementsModule } from './requirements/requirements.module';
import { TestPlansModule } from './test-plans/test-plans.module';
import { TestScenariosModule } from './test-scenarios/test-scenarios.module';
import { TestCasesModule } from './test-cases/test-cases.module';
import { TestDataModule } from './test-data/test-data.module';
import { EnvironmentsModule } from './environments/environments.module';
import { TestExecutionsModule } from './test-executions/test-executions.module';
import { DefectsModule } from './defects/defects.module';
import { AutomationModule } from './automation/automation.module';
import { ApiTestingModule } from './api-testing/api-testing.module';
import { PerformanceTestingModule } from './performance-testing/performance-testing.module';
import { SecurityTestingModule } from './security-testing/security-testing.module';
import { UatModule } from './uat/uat.module';
import { TraceabilityModule } from './traceability/traceability.module';
import { ProductPipelineModule } from './product-pipeline/product-pipeline.module';
import { DatabaseTestingModule } from './database-testing/database-testing.module';
import { ReleaseQualityModule } from './release-quality/release-quality.module';
import { SprintsModule } from './sprints/sprints.module';
import { BuildsModule } from './builds/builds.module';
import { ReportsModule } from './reports/reports.module';
import { AiModule } from './ai/ai.module';
import { AuthModule } from './auth/auth.module';
import { AuditLogModule } from './audit-log/audit-log.module';
import { UsersModule } from './users/users.module';
import { RolesModule } from './roles/roles.module';
import { AppSettingsModule } from './app-settings/app-settings.module';
import { AdminConfigModule } from './admin-config/admin-config.module';
import { NotificationsModule } from './notifications/notifications.module';
import { MyWorkModule } from './my-work/my-work.module';
import { TestTemplatesModule } from './test-templates/test-templates.module';
import { TargetsModule } from './targets/targets.module';
import { CredentialsModule } from './credentials/credentials.module';
import { ExecutionModule } from './execution/execution.module';
import { ESignaturesModule } from './e-signatures/e-signatures.module';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    AuditLogModule,
    UsersModule,
    RolesModule,
    AppSettingsModule,
    AdminConfigModule,
    NotificationsModule,
    MyWorkModule,
    TestTemplatesModule,
    TargetsModule,
    CredentialsModule,
    ExecutionModule,
    ESignaturesModule,
    OrganizationsModule,
    OrganizationDocumentsModule,
    BusinessUnitsModule,
    TeamsModule,
    ProjectsModule,
    ProductsModule,
    ProductDocumentsModule,
    ProductComponentsModule,
    ProductTeamMembersModule,
    RequirementsModule,
    TestPlansModule,
    TestScenariosModule,
    TestCasesModule,
    TestDataModule,
    EnvironmentsModule,
    TestExecutionsModule,
    DefectsModule,
    AutomationModule,
    ApiTestingModule,
    PerformanceTestingModule,
    SecurityTestingModule,
    UatModule,
    TraceabilityModule,
    ProductPipelineModule,
    DatabaseTestingModule,
    ReleaseQualityModule,
    SprintsModule,
    BuildsModule,
    ReportsModule,
    AiModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
