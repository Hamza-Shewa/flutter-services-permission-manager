import 'package:go_router/go_router.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/', builder: (c, s) => const _Landing()),
  GoRoute(path: '/home', builder: (c, s) => const HomePage()),
  GoRoute(path: '/other', builder: (c, s) => const OtherPage()),
  GoRoute(path: '/about', builder: (c, s) => const AboutPage()),
  GoRoute(path: '/signup', builder: (c, s) => const SignupPage()),
  GoRoute(path: '/faq', builder: (c, s) => const FaqPage()),
]);

// A page that is private to the router file.
class _Landing extends StatelessWidget {
  const _Landing();
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.go('/about'), child: const Text('About'));
}

class AboutPage extends StatelessWidget {
  const AboutPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class SignupPage extends StatelessWidget {
  const SignupPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class FaqPage extends StatelessWidget {
  const FaqPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}
