---
name: aigile-proof-copilot-prompt-java-java-junit
description: Get best practices for JUnit 5 unit testing, including data-driven tests
---

> **AIgile Proof resources:** paths under `.aigile-proof-core/` name the AIgile Proof resource folder. Use the workspace `.aigile-proof-core/` when it exists; otherwise read the same relative path from the `aigile-proof-core/` folder bundled in the installed `aigile-proof` Copilot plugin.

Resolve all .aigile-proof-core paths from the workspace root. Load only the task or reference needed for the current request. Follow task steps and elicit=true checkpoints exactly; never invent missing requirements. Read the project's applicable instructions first. Preserve user edits and ask before destructive actions. Use only tools actually available in copilot; shared references describe intent, not executable tool registrations. Missing MCP access is a blocker to report, not permission to fabricate results. Delegation and tool limits are instructions, not a sandbox policy. Inherit the user's model, approvals, trust and sandbox settings.

## Adapted Prompt Execution Context

Native prompt: .github/prompts/java/java-junit.prompt.md. This skill does not select an agent, model, or permission policy.

Source agent: "agent". Use the current host agent only within its existing permissions.

Source tools: ["changes","codebase","editFiles","problems","search"]. This explicit availability boundary overrides source agent tools in VS Code. Do not use tools outside it. If the host cannot honor an equivalent boundary, STOP and direct the user to the native prompt; never fall back to unrestricted edit-capable execution. These are NOT skill allowed-tools and grant no approvals.

Resolve required VS Code context tokens such as ${selection}, ${file}, ${workspaceFolder}, ${input:name} and #file: references from supplied context or permitted file access. Ask for missing inputs before proceeding; never invent editor state or blindly expand strings. Preserve literal examples (including code containing ${...} or #file:) unchanged. When running as a worker, return missing inputs, consent requests, and unavailable capabilities to the parent.

Use the user's request as arguments only after the execution context checks above. Source: .aigile-proof-core/prompts/java/java-junit.prompt.md


# JUnit 5+ Best Practices

Your goal is to help me write effective unit tests with JUnit 5, covering both standard and data-driven testing approaches.

## Project Setup

- Use a standard Maven or Gradle project structure.
- Place test source code in `src/test/java`.
- Include dependencies for `junit-jupiter-api`, `junit-jupiter-engine`, and `junit-jupiter-params` for parameterized tests.
- Use build tool commands to run tests: `mvn test` or `gradle test`.

## Test Structure

- Test classes should have a `Test` suffix, e.g., `CalculatorTest` for a `Calculator` class.
- Use `@Test` for test methods.
- Follow the Arrange-Act-Assert (AAA) pattern.
- Name tests using a descriptive convention, like `methodName_should_expectedBehavior_when_scenario`.
- Use `@BeforeEach` and `@AfterEach` for per-test setup and teardown.
- Use `@BeforeAll` and `@AfterAll` for per-class setup and teardown (must be static methods).
- Use `@DisplayName` to provide a human-readable name for test classes and methods.

## Standard Tests

- Keep tests focused on a single behavior.
- Avoid testing multiple conditions in one test method.
- Make tests independent and idempotent (can run in any order).
- Avoid test interdependencies.

## Data-Driven (Parameterized) Tests

- Use `@ParameterizedTest` to mark a method as a parameterized test.
- Use `@ValueSource` for simple literal values (strings, ints, etc.).
- Use `@MethodSource` to refer to a factory method that provides test arguments as a `Stream`, `Collection`, etc.
- Use `@CsvSource` for inline comma-separated values.
- Use `@CsvFileSource` to use a CSV file from the classpath.
- Use `@EnumSource` to use enum constants.

## Assertions

- Use the static methods from `org.junit.jupiter.api.Assertions` (e.g., `assertEquals`, `assertTrue`, `assertNotNull`).
- For more fluent and readable assertions, consider using a library like AssertJ (`assertThat(...).is...`).
- Use `assertThrows` or `assertDoesNotThrow` to test for exceptions.
- Group related assertions with `assertAll` to ensure all assertions are checked before the test fails.
- Use descriptive messages in assertions to provide clarity on failure.

## Mocking and Isolation

- Use a mocking framework like Mockito to create mock objects for dependencies.
- Use `@Mock` and `@InjectMocks` annotations from Mockito to simplify mock creation and injection.
- Use interfaces to facilitate mocking.

## Test Organization

- Group tests by feature or component using packages.
- Use `@Tag` to categorize tests (e.g., `@Tag("fast")`, `@Tag("integration")`).
- Use `@TestMethodOrder(MethodOrderer.OrderAnnotation.class)` and `@Order` to control test execution order when strictly necessary.
- Use `@Disabled` to temporarily skip a test method or class, providing a reason.
- Use `@Nested` to group tests in a nested inner class for better organization and structure.
