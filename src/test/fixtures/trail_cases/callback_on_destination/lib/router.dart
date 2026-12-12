import 'package:go_router/go_router.dart';
import 'pages.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/register', builder: (c, s) => const RegisterPage()),
  GoRoute(path: '/onboarding', builder: (c, s) => const OnboardingPage()),
  GoRoute(path: '/activation', builder: (c, s) => const ActivationPage()),
]);
