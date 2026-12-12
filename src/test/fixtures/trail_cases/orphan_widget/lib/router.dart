import 'package:go_router/go_router.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/home', builder: (c, s) => const HomePage()),
  GoRoute(path: '/signup', builder: (c, s) => const SignupPage()),
  GoRoute(path: '/terms', builder: (c, s) => const TermsPage()),
  GoRoute(path: '/help', builder: (c, s) => const HelpPage()),
]);
