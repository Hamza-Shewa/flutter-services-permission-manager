class SignUpButton extends StatelessWidget {
  const SignUpButton({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/signup'), child: const Text('Sign up'));
}
